import { BoxGeometry, Mesh, MeshBasicMaterial, OrthographicCamera, Scene, Vector3, type WebGLRenderer, WebGLRenderTarget } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentError, ViewerError } from "@anyfile/viewer-protocol";
import { captureSceneImage, type CaptureScene } from "./capture";
import { create3dViewer } from "./index";

const mockState = vi.hoisted(() => ({
  lost: false,
  loseDuringRender: false,
  renderError: null as Error | null,
  readError: null as Error | null,
  maxTextureSize: 8192,
  previousTarget: { id: "prev" } as unknown as WebGLRenderTarget,
  activeTarget: null as unknown as WebGLRenderTarget | null,
  setRenderTargetCalls: [] as Array<WebGLRenderTarget | null>,
  renderedCameras: [] as OrthographicCamera[],
  createdTargets: [] as Array<{ width: number; height: number; disposed: boolean }>,
  onRender: null as (() => void) | null,
  pixelFill: null as ((size: number, out: Uint8Array) => void) | null,
}));

vi.mock("three", async (original) => {
  const actual = await original<typeof import("three")>();
  class MockRenderTarget {
    width: number;
    height: number;
    disposed = false;
    constructor(width: number, height: number) {
      this.width = width;
      this.height = height;
      mockState.createdTargets.push(this);
    }
    dispose() {
      this.disposed = true;
    }
  }
  class MockWebGLRenderer {
    domElement = document.createElement("canvas");
    capabilities = {
      get maxTextureSize() {
        return mockState.maxTextureSize;
      },
    };
    getContext() {
      return { isContextLost: () => mockState.lost };
    }
    getRenderTarget() {
      return mockState.previousTarget;
    }
    setRenderTarget(target: WebGLRenderTarget | null) {
      mockState.activeTarget = target;
      mockState.setRenderTargetCalls.push(target);
    }
    clear() {}
    render(_scene: Scene, camera: OrthographicCamera) {
      mockState.renderedCameras.push(camera);
      mockState.onRender?.();
      if (mockState.loseDuringRender) mockState.lost = true;
      if (mockState.renderError) throw mockState.renderError;
    }
    readRenderTargetPixels(_target: WebGLRenderTarget, _x: number, _y: number, width: number, height: number, buffer: Uint8Array) {
      if (mockState.readError) throw mockState.readError;
      if (mockState.pixelFill) mockState.pixelFill(width, buffer);
      else buffer.fill(255, 0, width * height * 4);
    }
    setClearColor() {}
    setPixelRatio() {}
    setSize() {}
    dispose() {}
    forceContextLoss() {}
  }
  return {
    ...actual,
    WebGLRenderer: MockWebGLRenderer,
    WebGLRenderTarget: MockRenderTarget,
  };
});

let lastImageData: { width: number; height: number; data: Uint8ClampedArray } | null = null;
let getContextSpy: ReturnType<typeof vi.spyOn>;
let toBlobSpy: ReturnType<typeof vi.spyOn>;

function makeCapture(overrides: Partial<CaptureScene> = {}): CaptureScene {
  const renderer = {
    capabilities: {
      get maxTextureSize() {
        return mockState.maxTextureSize;
      },
    },
    getContext: () => ({ isContextLost: () => mockState.lost }),
    getRenderTarget: () => mockState.previousTarget,
    setRenderTarget: (target: WebGLRenderTarget | null) => {
      mockState.activeTarget = target;
      mockState.setRenderTargetCalls.push(target);
    },
    clear: () => {},
    render: (_scene: Scene, camera: OrthographicCamera) => {
      mockState.renderedCameras.push(camera);
      mockState.onRender?.();
      if (mockState.loseDuringRender) mockState.lost = true;
      if (mockState.renderError) throw mockState.renderError;
    },
    readRenderTargetPixels: (_target: WebGLRenderTarget, _x: number, _y: number, width: number, height: number, buffer: Uint8Array) => {
      if (mockState.readError) throw mockState.readError;
      if (mockState.pixelFill) mockState.pixelFill(width, buffer);
      else buffer.fill(255, 0, width * height * 4);
    },
  } as unknown as WebGLRenderer;

  return {
    renderer,
    scene: new Scene(),
    radius: 10,
    up: "y",
    planar: false,
    ...overrides,
  };
}

beforeEach(() => {
  mockState.lost = false;
  mockState.loseDuringRender = false;
  mockState.renderError = null;
  mockState.readError = null;
  mockState.maxTextureSize = 8192;
  mockState.activeTarget = null;
  mockState.setRenderTargetCalls = [];
  mockState.renderedCameras = [];
  mockState.createdTargets = [];
  mockState.onRender = null;
  mockState.pixelFill = null;
  lastImageData = null;

  getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (kind: string) {
    if (kind !== "2d") return null;
    return {
      createImageData: (width: number, height: number) => ({
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
      }),
      putImageData: (image: { width: number; height: number; data: Uint8ClampedArray }) => {
        lastImageData = image;
      },
    } as unknown as CanvasRenderingContext2D;
  });
  toBlobSpy = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (cb: BlobCallback, type?: string) {
    cb(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: type ?? "image/png" }));
  });
});

afterEach(() => {
  getContextSpy.mockRestore();
  toBlobSpy.mockRestore();
  document.body.replaceChildren();
});

describe("captureSceneImage", () => {
  it("positions orthographic camera with 1.25x bounding-sphere padding for top/front/right/iso (y-up and z-up)", async () => {
    const cases: Array<{ up: "y" | "z"; target: string; dir: [number, number, number]; upVec: [number, number, number] }> = [
      { up: "y", target: "top", dir: [0, 1, 0], upVec: [0, 0, -1] },
      { up: "y", target: "front", dir: [0, 0, 1], upVec: [0, 1, 0] },
      { up: "y", target: "right", dir: [1, 0, 0], upVec: [0, 1, 0] },
      { up: "y", target: "iso", dir: [1, 1, 1], upVec: [0, 1, 0] },
      { up: "z", target: "top", dir: [0, 0, 1], upVec: [0, 1, 0] },
      { up: "z", target: "front", dir: [0, -1, 0], upVec: [0, 0, 1] },
      { up: "z", target: "right", dir: [1, 0, 0], upVec: [0, 0, 1] },
      { up: "z", target: "iso", dir: [1, -1, 1], upVec: [0, 0, 1] },
    ];

    for (const c of cases) {
      mockState.renderedCameras = [];
      const blob = await captureSceneImage(makeCapture({ up: c.up, radius: 10 }), {
        target: c.target,
        maxDimension: 64,
      });
      expect(blob.type).toBe("image/png");
      const camera = mockState.renderedCameras[0]!;
      expect(camera.left).toBeCloseTo(-12.5);
      expect(camera.right).toBeCloseTo(12.5);
      expect(camera.top).toBeCloseTo(12.5);
      expect(camera.bottom).toBeCloseTo(-12.5);
      const expectedPos = new Vector3(...c.dir).normalize().multiplyScalar(100);
      expect(camera.position.x).toBeCloseTo(expectedPos.x);
      expect(camera.position.y).toBeCloseTo(expectedPos.y);
      expect(camera.position.z).toBeCloseTo(expectedPos.z);
      expect(camera.up.x).toBeCloseTo(c.upVec[0]);
      expect(camera.up.y).toBeCloseTo(c.upVec[1]);
      expect(camera.up.z).toBeCloseTo(c.upVec[2]);
    }
  });

  it("defaults to iso for 3D models and top for planar drawings", async () => {
    await captureSceneImage(makeCapture({ planar: false, up: "y", radius: 10 }), { maxDimension: 32 });
    const isoPos = new Vector3(1, 1, 1).normalize().multiplyScalar(100);
    expect(mockState.renderedCameras[0]!.position.distanceTo(isoPos)).toBeLessThan(1e-5);

    mockState.renderedCameras = [];
    await captureSceneImage(makeCapture({ planar: true, up: "z", radius: 10 }), { maxDimension: 32 });
    const topPos = new Vector3(0, 0, 1).multiplyScalar(100);
    expect(mockState.renderedCameras[0]!.position.distanceTo(topPos)).toBeLessThan(1e-5);
  });

  it("supports view: prefix and trims whitespace around targets", async () => {
    const frontPos = new Vector3(0, 0, 1).multiplyScalar(100);
    for (const target of [" front ", "view:front", "  view: front  "]) {
      mockState.renderedCameras = [];
      await captureSceneImage(makeCapture({ up: "y", radius: 10 }), { target, maxDimension: 32 });
      expect(mockState.renderedCameras[0]!.position.distanceTo(frontPos)).toBeLessThan(1e-5);
    }

    // Whitespace-only target falls back to default view.
    mockState.renderedCameras = [];
    await captureSceneImage(makeCapture({ up: "y", planar: true, radius: 10 }), { target: "   ", maxDimension: 32 });
    const topPos = new Vector3(0, 1, 0).multiplyScalar(100);
    expect(mockState.renderedCameras[0]!.position.distanceTo(topPos)).toBeLessThan(1e-5);
  });

  it("rejects invalid targets with target-not-found and invalid maxDimension with invalid-argument", async () => {
    for (const bad of ["back", "view:back", "view:", "page:1"]) {
      const err = await captureSceneImage(makeCapture(), { target: bad, maxDimension: 64 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AgentError);
      expect((err as AgentError).code).toBe("target-not-found");
    }

    for (const badDim of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
      const err = await captureSceneImage(makeCapture(), { maxDimension: badDim }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AgentError);
      expect((err as AgentError).code).toBe("invalid-argument");
    }
  });

  it("caps capture dimensions to 4096 (16M px) and renderer.capabilities.maxTextureSize", async () => {
    mockState.maxTextureSize = 16384;
    await captureSceneImage(makeCapture(), { maxDimension: 12000 });
    expect(mockState.createdTargets[0]!.width).toBe(4096);
    expect(mockState.createdTargets[0]!.height).toBe(4096);

    mockState.createdTargets = [];
    mockState.maxTextureSize = 512;
    await captureSceneImage(makeCapture(), { maxDimension: 2048 });
    expect(mockState.createdTargets[0]!.width).toBe(512);
    expect(mockState.createdTargets[0]!.height).toBe(512);
  });

  it("flips WebGL bottom-up rows into top-down 2D canvas pixels", async () => {
    mockState.pixelFill = (_size, out) => {
      // Row 0 (bottom in WebGL): red; Row 1 (top in WebGL): blue
      out.set([255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255]);
    };
    await captureSceneImage(makeCapture(), { maxDimension: 2 });
    expect(Array.from(lastImageData!.data)).toEqual([
      0, 0, 255, 255, 0, 0, 255, 255,
      255, 0, 0, 255, 255, 0, 0, 255,
    ]);
  });

  it("honours AbortSignal before and during rendering", async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(captureSceneImage(makeCapture(), { maxDimension: 64, signal: preAborted.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(mockState.createdTargets).toHaveLength(0);

    const midAbort = new AbortController();
    mockState.onRender = () => midAbort.abort();
    await expect(captureSceneImage(makeCapture(), { maxDimension: 64, signal: midAbort.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(mockState.createdTargets[0]!.disposed).toBe(true);
  });

  it("rejects cleanly when WebGL context is lost before or during capture", async () => {
    mockState.lost = true;
    const beforeErr = await captureSceneImage(makeCapture(), { maxDimension: 64 }).catch((e: unknown) => e);
    expect(beforeErr).toBeInstanceOf(AgentError);
    expect((beforeErr as AgentError).code).toBe("runtime-unavailable");
    expect(mockState.createdTargets).toHaveLength(0);

    mockState.lost = false;
    mockState.loseDuringRender = true;
    const duringErr = await captureSceneImage(makeCapture(), { maxDimension: 64 }).catch((e: unknown) => e);
    expect(duringErr).toBeInstanceOf(AgentError);
    expect((duringErr as AgentError).code).toBe("runtime-unavailable");
    expect(mockState.createdTargets[0]!.disposed).toBe(true);
  });

  it("disposes WebGLRenderTarget and restores previous render target when render or readback throws", async () => {
    mockState.renderError = new Error("GPU draw failure");
    await expect(captureSceneImage(makeCapture(), { maxDimension: 64 })).rejects.toThrow("GPU draw failure");
    expect(mockState.createdTargets[0]!.disposed).toBe(true);
    expect(mockState.setRenderTargetCalls.at(-1)).toBe(mockState.previousTarget);

    mockState.renderError = null;
    mockState.createdTargets = [];
    mockState.setRenderTargetCalls = [];
    mockState.readError = new Error("GPU readback failure");
    await expect(captureSceneImage(makeCapture(), { maxDimension: 64 })).rejects.toThrow("GPU readback failure");
    expect(mockState.createdTargets[0]!.disposed).toBe(true);
    expect(mockState.setRenderTargetCalls.at(-1)).toBe(mockState.previousTarget);
  });

  it("rejects create3dViewer().captureImage after webglcontextlost or dispose", async () => {
    const root = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    const viewer = create3dViewer(document.body, { root }, "en", "Cube");
    const canvas = viewer.root.querySelector("canvas")!;

    canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    await expect(viewer.captureImage({ maxDimension: 64 })).rejects.toBeInstanceOf(ViewerError);

    canvas.dispatchEvent(new Event("webglcontextrestored"));
    const blob = await viewer.captureImage({ maxDimension: 64 });
    expect(blob.type).toBe("image/png");

    viewer.dispose();
    await expect(viewer.captureImage({ maxDimension: 64 })).rejects.toBeInstanceOf(ViewerError);
  });
});

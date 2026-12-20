import { afterEach, expect, it, vi } from "vitest";
import { disposeObject, inspectObject } from "@anyfile/rendering-3d";
import type { ParsedSkpScene } from "./skp";
import { loadSkp } from "./skp-adapter";

const instances: FakeWorker[] = [];
class FakeWorker {
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() { instances.push(this); }
}

function context(signal = new AbortController().signal) {
  vi.stubGlobal("Worker", FakeWorker);
  return { file: new File([], "model.skp"), container: document.createElement("div"), signal, locale: "en" as const, reportProgress: vi.fn() };
}

function sampleParsedScene(texturesOmitted = false): ParsedSkpScene {
  return {
    resources: [{
      id: "mesh_0",
      name: "Box",
      primitives: [{
        positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
        uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
        indices: new Uint16Array([0, 1, 2]),
        materialIndex: 0,
      }],
      matrices: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    }],
    materials: [{
      baseColor: [0.8, 0.8, 0.8, 1],
      metallic: 0,
      roughness: 0.8,
      doubleSided: true,
      alphaMode: "OPAQUE",
      alphaCutoff: 0.5,
      textureIndex: -1,
    }],
    textures: [],
    texturesOmitted,
  };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); instances.length = 0; });

it("terminates decoding on cancellation", async () => {
  const controller = new AbortController();
  const result = loadSkp(new ArrayBuffer(32), context(controller.signal));
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(instances[0].terminate).toHaveBeenCalledOnce();
});

it("does not create a worker for an already cancelled open", async () => {
  const controller = new AbortController(); controller.abort();
  await expect(loadSkp(new ArrayBuffer(0), context(controller.signal))).rejects.toMatchObject({ name: "AbortError" });
  expect(instances).toHaveLength(0);
});

it("bounds decoding time and terminates a stuck parser", async () => {
  vi.useFakeTimers();
  const result = loadSkp(new ArrayBuffer(32), context());
  const assertion = expect(result).rejects.toMatchObject({ code: "resource-limit", message: expect.stringContaining("parsing time") });
  await vi.advanceTimersByTimeAsync(120_000);
  await assertion;
  expect(instances[0].terminate).toHaveBeenCalledOnce();
});

it.each(["resource-limit", "invalid-file"])("cleans up on %s", async error => {
  const result = loadSkp(new ArrayBuffer(32), context());
  instances[0].onmessage!({ data: { type: "error", error } });
  await expect(result).rejects.toBeInstanceOf(Error);
  expect(instances[0].terminate).toHaveBeenCalledOnce();
});

it("preserves the specific exceeded budget and values across the worker boundary", async () => {
  const result = loadSkp(new ArrayBuffer(32), context());
  instances[0].onmessage!({ data: { type: "error", error: "resource-limit", detail: { metric: "entry", actual: 600, limit: 512, unit: "MiB" } } });
  await expect(result).rejects.toMatchObject({ code: "resource-limit", message: "SketchUp expanded entry size: 600 MiB; viewer limit: 512 MiB." });
});

it("forwards worker progress, releases the worker after success, and builds the 3D scene directly", async () => {
  const ctx = context();
  const result = loadSkp(new Blob([new Uint8Array(32)]), ctx);
  expect(instances[0].postMessage).toHaveBeenCalledWith(expect.any(Blob));
  instances[0].onmessage!({ data: { type: "progress", stage: "build_scene", current: 1500, total: 1500 } });
  expect(ctx.reportProgress).toHaveBeenCalledWith(expect.objectContaining({ stage: "parsing", message: expect.stringContaining("1,500") }));
  instances[0].onmessage!({ data: { type: "done", scene: sampleParsedScene(true) } });
  const doc = await result;
  try {
    expect(doc.units).toBe("m");
    expect(doc.description).toContain("SketchUp geometry preview");
    expect(doc.description).toContain("Textures were omitted");
    expect(inspectObject(doc.root).triangles).toBe(1);
    expect(instances[0].terminate).toHaveBeenCalledOnce();
  } finally {
    disposeObject(doc.root);
  }
});

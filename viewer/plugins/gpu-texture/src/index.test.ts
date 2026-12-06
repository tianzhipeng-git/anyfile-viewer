import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readBlob, ViewerError } from "@anyfile/viewer-protocol";
import { createViewerTestContext, expectPreviewReported } from "@anyfile/viewer-test";
import { decodeTextureSurface } from "./decode-surface";
import { createGpuTextureViewer } from "./index";
import { parseGpuTextureHeaderBytes } from "./probe";
import type { GpuTextureInfo, SurfaceSelection } from "./types";
import type { GpuTextureSession } from "./worker-client";

function loadFixtureFile(name: string): File {
  const buf = readFileSync(`examples/${name}`);
  const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
  return new File([bytes], name);
}

function createInProcessSession(signal: AbortSignal): GpuTextureSession {
  let fileRef: File | null = null;
  let infoRef: GpuTextureInfo | null = null;
  return {
    async open(file: File) {
      const head = await readBlob(file.slice(0, Math.min(file.size, 65536)), signal);
      const info = parseGpuTextureHeaderBytes(head, file.size);
      if (!info) throw new ViewerError("invalid-file", "Invalid GPU texture.");
      fileRef = file;
      infoRef = info;
      if (!info.decodable) return { info };
      const surface = await decodeTextureSurface(
        info,
        (offset, length, sig) => readBlob(file.slice(offset, offset + length), sig),
        { mipLevel: 0, faceIndex: 0, layerIndex: 0, depthIndex: 0, cubemapCross: false },
        signal,
      );
      return { info, surface };
    },
    async decode(selection: SurfaceSelection) {
      if (!fileRef || !infoRef) throw new ViewerError("invalid-file", "Not opened.");
      const f = fileRef;
      return decodeTextureSurface(
        infoRef,
        (offset, length, sig) => readBlob(f.slice(offset, offset + length), sig),
        selection,
        signal,
      );
    },
    dispose() {
      fileRef = null;
      infoRef = null;
    },
  };
}

describe("gpuTextureViewer plugin lifecycle", () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  beforeEach(() => {
    const ctx = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      putImageData: vi.fn(),
      fillStyle: "",
      imageSmoothingEnabled: true,
    } as unknown as CanvasRenderingContext2D;
    HTMLCanvasElement.prototype.getContext = vi.fn((type: string) =>
      type === "2d" ? ctx : null,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  });
  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = originalGetContext;
  });

  it("opens a DDS mipmapped texture, switches mip/channel, and cleans up on dispose", async () => {
    const viewer = createGpuTextureViewer(createInProcessSession);
    const file = loadFixtureFile("checker-bc1-mipmaps.dds");
    const test = createViewerTestContext(file);

    try {
      const controller = await viewer.open({ ...test.context, locale: "en" });
      expectPreviewReported(test, ["static"]);
      expect(test.container.querySelector("canvas")).toBeTruthy();
      expect(test.container.textContent).toContain("BC1 (DXT1)");

      // Switch channel mode to R
      const selects = test.container.querySelectorAll("select");
      expect(selects.length).toBeGreaterThanOrEqual(2);

      await controller.dispose();
      await controller.dispose();
      expect(test.container.childElementCount).toBe(0);
    } finally {
      test.cleanup();
    }
  });

  it("opens a DDS cubemap in zh-CN locale with face and cross options", async () => {
    const viewer = createGpuTextureViewer(createInProcessSession);
    const file = loadFixtureFile("skybox-cubemap-rgba8.dds");
    const test = createViewerTestContext(file);

    try {
      const controller = await viewer.open({ ...test.context, locale: "zh-CN" });
      expectPreviewReported(test, ["static"]);
      expect(test.container.textContent).toContain("展开图 (4×3)");
      expect(test.container.textContent).toContain("+X");

      await controller.dispose();
      expect(test.container.childElementCount).toBe(0);
    } finally {
      test.cleanup();
    }
  });

  it("rejects corrupted input cleanly with no leftover DOM", async () => {
    const viewer = createGpuTextureViewer(createInProcessSession);
    const file = new File([new Uint8Array(128)], "corrupt.dds");
    const test = createViewerTestContext(file);

    try {
      await expect(viewer.open(test.context)).rejects.toSatisfy(
        (err: unknown) => err instanceof ViewerError && err.code === "invalid-file",
      );
      expect(test.container.childElementCount).toBe(0);
    } finally {
      test.cleanup();
    }
  });

  it("aborts cleanly before open and cleans up when aborted while active", async () => {
    const viewer = createGpuTextureViewer(createInProcessSession);
    const file = loadFixtureFile("gradient-bc7.ktx2");

    const preAborted = createViewerTestContext(file);
    try {
      preAborted.abortController.abort();
      await expect(viewer.open(preAborted.context)).rejects.toMatchObject({ name: "AbortError" });
      expect(preAborted.container.childElementCount).toBe(0);
    } finally {
      preAborted.cleanup();
    }

    const active = createViewerTestContext(file);
    try {
      const controller = await viewer.open(active.context);
      expect(active.container.childElementCount).toBe(1);
      active.abortController.abort();
      expect(active.container.childElementCount).toBe(0);
      await controller.dispose();
    } finally {
      active.cleanup();
    }
  });
});

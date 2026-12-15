// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { AgentError, ViewerError } from "@anyfile/viewer-protocol";
import type { BookSource } from "@anyfile/archive-metadata-viewer/book-source";
import { captureComicPage } from "./capture";

describe("comic-book captureImage", () => {
  it("captures requested comic pages by page:N with abort and dispose guards", async () => {
    const read = vi.fn(async () => new Uint8Array([137, 80, 78, 71]));
    const zip: BookSource = {
      entries: new Map(),
      read,
      dispose: vi.fn(async () => {}),
    };
    const pages = [
      { path: "001.png", type: "FrontCover", double: false },
      { path: "002.png", type: "", double: false },
    ];
    const ctx2d = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() };
    const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx2d as unknown as CanvasRenderingContext2D);
    const toBlobSpy = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (cb, type) {
      cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: type ?? "image/png" }));
    });
    const bitmap = { width: 400, height: 600, close: vi.fn() };
    vi.stubGlobal("createImageBitmap", vi.fn(async () => bitmap));

    try {
      const open = new AbortController();
      const p1 = await captureComicPage(zip, pages, { maxDimension: 300 }, open.signal, () => false);
      expect(p1.type).toBe("image/png");
      expect(read).toHaveBeenLastCalledWith("001.png", expect.any(Number), expect.any(AbortSignal));

      const p2 = await captureComicPage(zip, pages, { target: "page:2", maxDimension: 300 }, open.signal, () => false);
      expect(p2.type).toBe("image/png");
      expect(read).toHaveBeenLastCalledWith("002.png", expect.any(Number), expect.any(AbortSignal));

      for (const bad of ["page:0", "page:3", "invalid"]) {
        const err = await captureComicPage(zip, pages, { target: bad, maxDimension: 300 }, open.signal, () => false).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(AgentError);
        expect((err as AgentError).code).toBe("target-not-found");
      }

      await expect(
        captureComicPage(zip, pages, { maxDimension: 300 }, open.signal, () => true),
      ).rejects.toBeInstanceOf(ViewerError);
    } finally {
      getCtxSpy.mockRestore();
      toBlobSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

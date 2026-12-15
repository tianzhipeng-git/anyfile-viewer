// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { AgentError, ViewerError } from "@anyfile/viewer-protocol";
import type { PublicationSource } from "./types";
import { createPublicationViewport } from "./viewport";

describe("createPublicationViewport captureImage", () => {
  it("captures requested chapters by chapter:N, page:N, or bare number with protocol guards", async () => {
    const disposedChapters: string[] = [];
    const loadSection = vi.fn(async (path: string) => ({
      html: `<!doctype html><html><body><h1>${path}</h1><p>Body text for ${path}</p></body></html>`,
      links: [],
      missingResources: 0,
      dispose: () => {
        disposedChapters.push(path);
      },
    }));
    const book: PublicationSource = {
      title: "Sample Book",
      author: "Author",
      spine: [
        { id: "ch1", path: "ch1.xhtml" },
        { id: "ch2", path: "ch2.xhtml" },
      ],
      toc: [{ label: "Chapter 1", path: "ch1.xhtml", fragment: "" }],
      loadSection,
    };

    const ctx2d = { fillStyle: "", font: "", fillRect: vi.fn(), fillText: vi.fn(), drawImage: vi.fn() };
    const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx2d as unknown as CanvasRenderingContext2D);
    const toBlobSpy = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
      this: HTMLCanvasElement,
      cb: BlobCallback,
      type?: string,
    ) {
      cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: type ?? "image/png" }));
    });
    vi.stubGlobal("Image", class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    });

    try {
      const root = document.createElement("div");
      const viewport = createPublicationViewport(root, book, "en");
      loadSection.mockClear();

      const ch1 = await viewport.captureImage({ maxDimension: 400 });
      expect(ch1.type).toBe("image/png");
      expect(loadSection).toHaveBeenLastCalledWith("ch1.xhtml", expect.any(AbortSignal));

      const ch2 = await viewport.captureImage({ target: "chapter:2", maxDimension: 400 });
      expect(ch2.type).toBe("image/png");
      expect(loadSection).toHaveBeenLastCalledWith("ch2.xhtml", expect.any(AbortSignal));

      const page2 = await viewport.captureImage({ target: "page:2", maxDimension: 400 });
      expect(page2.type).toBe("image/png");

      const num2 = await viewport.captureImage({ target: "2", maxDimension: 400 });
      expect(num2.type).toBe("image/png");

      expect(disposedChapters).toContain("ch1.xhtml");
      expect(disposedChapters).toContain("ch2.xhtml");

      for (const badTarget of ["chapter:0", "chapter:3", "invalid"]) {
        const err = await viewport.captureImage({ target: badTarget, maxDimension: 400 }).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(AgentError);
        expect((err as AgentError).code).toBe("target-not-found");
      }

      const badDim = await viewport.captureImage({ maxDimension: 0 }).catch((e: unknown) => e);
      expect(badDim).toBeInstanceOf(AgentError);
      expect((badDim as AgentError).code).toBe("invalid-argument");

      const aborted = new AbortController();
      aborted.abort();
      await expect(viewport.captureImage({ maxDimension: 400, signal: aborted.signal })).rejects.toMatchObject({
        name: "AbortError",
      });

      viewport.dispose();
      await expect(viewport.captureImage({ maxDimension: 400 })).rejects.toBeInstanceOf(ViewerError);
    } finally {
      getCtxSpy.mockRestore();
      toBlobSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

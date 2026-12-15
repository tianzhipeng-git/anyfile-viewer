// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { AgentError, ViewerError } from "@anyfile/viewer-protocol";
import { captureIworkTarget, resolveIworkCaptureTarget } from "./capture";
import type { IworkModel } from "./model";
import type { IworkCopy } from "./ui";

const KEYNOTE_MODEL: IworkModel = {
  app: "keynote",
  generation: "iwa",
  sections: [
    { role: "slide", paragraphs: ["Slide 1 Title"], notes: ["Speaker note"] },
    { role: "slide", paragraphs: ["Slide 2 Body"], notes: [] },
  ],
};

const PAGES_MODEL: IworkModel = {
  app: "pages",
  generation: "iwa",
  sections: [
    { role: "body", paragraphs: ["Hello Pages"], notes: [] },
    { role: "text-boxes", paragraphs: ["Sidebar callout"], notes: [] },
  ],
};

const COPY: IworkCopy = {
  pages: "Pages", keynote: "Keynote", modern: "Modern", legacy: "Legacy",
  slides: (n) => `${n} slides`, paragraphs: (n) => `${n} paragraphs`,
  preview: "Preview", body: "Body", textBoxes: "Text boxes", slide: (n) => `Slide ${n}`,
  notes: "Notes", emptySlide: "Empty", noText: "No text", limitation: "Limitation",
};

describe("iWork captureImage", () => {
  it("resolves Keynote slide, Pages role, preview, and indexed targets", () => {
    expect(resolveIworkCaptureTarget(KEYNOTE_MODEL, "blob:preview", undefined)).toEqual({ kind: "section", index: 0 });
    expect(resolveIworkCaptureTarget(KEYNOTE_MODEL, "blob:preview", "slide:2")).toEqual({ kind: "section", index: 1 });
    expect(resolveIworkCaptureTarget(KEYNOTE_MODEL, "blob:preview", "page:2")).toEqual({ kind: "section", index: 1 });
    expect(resolveIworkCaptureTarget(KEYNOTE_MODEL, "blob:preview", "preview")).toEqual({ kind: "preview" });
    expect(resolveIworkCaptureTarget(PAGES_MODEL, undefined, "body")).toEqual({ kind: "section", index: 0 });
    expect(resolveIworkCaptureTarget(PAGES_MODEL, undefined, "text-boxes")).toEqual({ kind: "section", index: 1 });
    expect(resolveIworkCaptureTarget(PAGES_MODEL, undefined, "section:2")).toEqual({ kind: "section", index: 1 });

    for (const bad of ["slide:0", "slide:3", "preview", "unknown"]) {
      expect(() => resolveIworkCaptureTarget(PAGES_MODEL, undefined, bad)).toThrow(AgentError);
    }
  });

  it("captures an iWork target to PNG and enforces dispose guard", async () => {
    const ctx2d = { fillStyle: "", font: "", fillRect: vi.fn(), fillText: vi.fn(), drawImage: vi.fn() };
    const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx2d as unknown as CanvasRenderingContext2D);
    const toBlobSpy = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (cb, type) {
      cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: type ?? "image/png" }));
    });
    vi.stubGlobal("Image", class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    });

    try {
      const open = new AbortController();
      const root = document.createElement("div");
      const blob = await captureIworkTarget(root, KEYNOTE_MODEL, undefined, new Map(), COPY, { target: "slide:2", maxDimension: 480 }, open.signal, () => false);
      expect(blob.type).toBe("image/png");
      await expect(
        captureIworkTarget(root, KEYNOTE_MODEL, undefined, new Map(), COPY, { target: "slide:1", maxDimension: 480 }, open.signal, () => true),
      ).rejects.toBeInstanceOf(ViewerError);
    } finally {
      getCtxSpy.mockRestore();
      toBlobSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

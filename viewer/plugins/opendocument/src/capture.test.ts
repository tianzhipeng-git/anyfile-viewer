// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AgentError, ViewerError } from "@anyfile/viewer-protocol";
import { createViewerTestContext } from "@anyfile/viewer-test";

import { captureOpenDocument, odtCaptureSections, resolveOpenDocumentCaptureTarget } from "./capture";
import { openDocumentViewer } from "./index";
import { parseOdfDocument } from "./odf-model";
import { openOdfPackage } from "./odf-package";
import type { OpenDocumentCopy } from "./ui";

const EXAMPLES = resolve(process.cwd(), "examples");

async function parseExample(name: string) {
  const bytes = new Uint8Array(readFileSync(resolve(EXAMPLES, name)));
  const pkg = await openOdfPackage(new File([bytes], name), new AbortController().signal);
  try {
    return await parseOdfDocument(pkg);
  } finally {
    await pkg.dispose();
  }
}

function stubCanvas() {
  const ctx2d = { fillStyle: "", font: "", fillRect: vi.fn(), fillText: vi.fn(), drawImage: vi.fn() };
  const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx2d as unknown as CanvasRenderingContext2D);
  const toBlobSpy = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (cb: BlobCallback, type?: string) {
    cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: type ?? "image/png" }));
  });
  vi.stubGlobal("Image", class {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) { queueMicrotask(() => this.onload?.()); }
  });
  return { ctx2d, getCtxSpy, toBlobSpy };
}

describe("opendocument captureImage", () => {
  it("resolves ODP slide targets and ODT document/section targets", async () => {
    const odp = await parseExample("sample.odp");
    expect(odp.kind).toBe("odp");
    expect(resolveOpenDocumentCaptureTarget(odp, undefined)).toEqual({ kind: "slide", index: 0 });
    expect(resolveOpenDocumentCaptureTarget(odp, "slide:2")).toEqual({ kind: "slide", index: 1 });
    expect(resolveOpenDocumentCaptureTarget(odp, "page:3")).toEqual({ kind: "slide", index: 2 });
    expect(resolveOpenDocumentCaptureTarget(odp, "2")).toEqual({ kind: "slide", index: 1 });
    for (const bad of ["slide:0", "slide:4", "4", "document", "unknown"]) {
      expect(() => resolveOpenDocumentCaptureTarget(odp, bad)).toThrow(AgentError);
    }

    const odt = await parseExample("sample.odt");
    expect(odt.kind).toBe("odt");
    expect(resolveOpenDocumentCaptureTarget(odt, undefined)).toEqual({ kind: "document" });
    expect(resolveOpenDocumentCaptureTarget(odt, "document")).toEqual({ kind: "document" });
    expect(resolveOpenDocumentCaptureTarget(odt, "section:2")).toEqual({ kind: "section", index: 1 });
    expect(resolveOpenDocumentCaptureTarget(odt, "3")).toEqual({ kind: "section", index: 2 });
    for (const bad of ["section:0", "section:4", "slide:1", "4", "unknown"]) {
      expect(() => resolveOpenDocumentCaptureTarget(odt, bad)).toThrow(AgentError);
    }
    if (odt.kind === "odt") {
      const sections = odtCaptureSections(odt);
      expect(sections).toHaveLength(3);
      expect(sections.map((s) => s.index)).toEqual([1, 2, 3]);
      expect(sections[0]!.heading.kind).toBe("heading");
    }
  });

  it("captures ODT document and section targets to PNG", async () => {
    const doc = await parseExample("sample.odt");
    const { ctx2d, getCtxSpy, toBlobSpy } = stubCanvas();
    try {
      const open = new AbortController();
      const copy = {} as OpenDocumentCopy;
      const blob = await captureOpenDocument(doc, new Map(), copy, { maxDimension: 512 }, open.signal, () => false);
      expect(blob.type).toBe("image/png");
      expect(ctx2d.drawImage).toHaveBeenCalledTimes(1);

      const section = await captureOpenDocument(
        doc,
        new Map(),
        copy,
        { target: "section:2", maxDimension: 512 },
        open.signal,
        () => false,
      );
      expect(section.type).toBe("image/png");

      await expect(
        captureOpenDocument(doc, new Map(), copy, { target: "section:9", maxDimension: 512 }, open.signal, () => false),
      ).rejects.toBeInstanceOf(AgentError);
      await expect(
        captureOpenDocument(doc, new Map(), copy, { maxDimension: 512 }, open.signal, () => true),
      ).rejects.toBeInstanceOf(ViewerError);
    } finally {
      getCtxSpy.mockRestore();
      toBlobSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("exposes captureImage through the viewer controller for .odp slides with protocol guards", async () => {
    const { ctx2d, getCtxSpy, toBlobSpy } = stubCanvas();
    const test = createViewerTestContext(new File([new Uint8Array(readFileSync(resolve(EXAMPLES, "sample.odp")))], "sample.odp"));
    try {
      const controller = await openDocumentViewer.open(test.context);
      expect(typeof controller.captureImage).toBe("function");
      const blob = await controller.captureImage!({ target: "slide:2", maxDimension: 400 });
      expect(blob.type).toBe("image/png");
      expect(ctx2d.drawImage).toHaveBeenCalled();

      const badDim = await controller.captureImage!({ maxDimension: 0 }).catch((e: unknown) => e);
      expect(badDim).toBeInstanceOf(AgentError);

      await controller.dispose();
      await expect(controller.captureImage!({ maxDimension: 300 })).rejects.toBeInstanceOf(ViewerError);
    } finally {
      getCtxSpy.mockRestore();
      toBlobSpy.mockRestore();
      vi.unstubAllGlobals();
      test.cleanup();
    }
  });
});

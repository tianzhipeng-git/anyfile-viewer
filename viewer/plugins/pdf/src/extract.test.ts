// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { DEFAULT_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import { PureDomMatrix, installDomMatrixPolyfill } from "./dom-matrix-polyfill";
import extractor from "./extract";
import { readAnnotations } from "./pdf-extras";

const EXAMPLES = resolve(process.cwd(), "examples");
/** The prepared `public/vendor/` tree (pdf.js CMaps and standard fonts). */
const VENDOR_ROOT = resolve(process.cwd(), "../../../public/vendor");
const vendor: VendorAssets = {
  url: async (path) => pathToFileURL(resolve(VENDOR_ROOT, path)).href,
  bytes: async (path) => new Uint8Array(readFileSync(resolve(VENDOR_ROOT, path))),
};

function context(name: string): ExtractContext {
  const filePath = resolve(EXAMPLES, name);
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes], name),
    vendor,
    signal: new AbortController().signal,
  };
}

describe("pdf ./extract", () => {
  it("passes extractor compliance on the real PDF samples", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "multipage-outline.pdf",
        filePath: resolve(EXAMPLES, "multipage-outline.pdf"),
        targetId: "page:2",
        filter: "column",
        invalidBytes: new TextEncoder().encode("%PDF-1.7\nnot really a pdf"),
      },
      {
        name: "demo.pdf",
        filePath: resolve(EXAMPLES, "demo.pdf"),
      },
      {
        name: "form-annotations-attachments.pdf",
        filePath: resolve(EXAMPLES, "form-annotations-attachments.pdf"),
        targetId: "page:1",
      },
    ]);
  }, 30_000);

  it("reports page count, document info, outline and page sizes", async () => {
    const inspected = await extractor.inspect(context("multipage-outline.pdf"));
    expect(inspected.metadata).toMatchObject({
      pageCount: 3,
      pdfVersion: "1.7",
      encrypted: false,
      documentInfo: { Title: "AnyFile PDF Sample", Author: "AnyFile Viewer", Keywords: "pdf, outline, sample" },
      pageSizes: ["595 x 842 pt", "842 x 595 pt"],
      sampledPages: 3,
      sampledPagesWithText: 3,
      outline: ["Chapter 1 Introduction", "Chapter 2 Results", "Appendix Landscape Table"],
    });
    expect(inspected.targets.map((target) => target.id)).toEqual(["page:1", "page:2", "page:3"]);
  }, 30_000);

  it("reads page text line by line in reading order", async () => {
    const page = await extractor.read(context("multipage-outline.pdf"), { target: "page:2", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(page.content).toBe([
      "## Page 2",
      "",
      "Chapter 2 Results",
      "Second page body text with keyword Lighthouse.",
      "Left column Right column",
    ].join("\n"));

    const doc = await extractor.read(context("multipage-outline.pdf"), { maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(doc.content.startsWith("# AnyFile PDF Sample\n")).toBe(true);
    expect(doc.content).toContain("Name Value\nalpha 42");

    const demo = await extractor.read(context("demo.pdf"), { target: "page:1", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(demo.content).toContain("afafafafsf");
  }, 30_000);

  it("maps password-protected PDFs to encrypted-file", async () => {
    await expect(extractor.inspect(context("encrypted-password.pdf"))).rejects.toMatchObject({ code: "encrypted-file" });
  }, 30_000);

  it("inspects AcroForm fields, annotations and embedded attachments", async () => {
    const inspected = await extractor.inspect(context("form-annotations-attachments.pdf"));
    expect(inspected.metadata).toMatchObject({
      formFieldCount: 3,
      annotationCount: 1,
      attachmentCount: 1,
      formFields: [
        { name: "applicant_name", type: "text", value: "Alice Zhang", page: 1 },
        { name: "agree_terms", type: "checkbox", value: "Yes", page: 1 },
        { name: "department", type: "combobox", value: "Engineering", page: 1 },
      ],
      annotations: [{ page: 1, type: "Text", author: "Reviewer Bob", contents: "Please review the totals." }],
      attachments: [{ id: "invoice.xml", name: "invoice.xml", description: "Sample invoice XML" }],
    });
    expect(inspected.targets.map((target) => target.id)).toEqual([
      "page:1",
      "form",
      "annotations",
      "attachment:invoice.xml",
    ]);
  }, 30_000);

  it("reads form fields and annotations as markdown targets", async () => {
    const form = await extractor.read(context("form-annotations-attachments.pdf"), {
      target: "form",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(form.content).toBe([
      "# Form fields",
      "",
      "- **applicant_name** (text, page 1): Alice Zhang",
      "- **agree_terms** (checkbox, page 1): Yes",
      "- **department** (combobox, page 1): Engineering",
    ].join("\n"));

    const annotations = await extractor.read(context("form-annotations-attachments.pdf"), {
      target: "annotations",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(annotations.content).toBe(["# Annotations", "", "## Page 1", "", "- **Text** — Reviewer Bob: Please review the totals."].join("\n"));

    const filtered = await extractor.read(context("form-annotations-attachments.pdf"), {
      target: "annotations",
      filter: "totals",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(filtered.filterApplied).toBe(true);
    expect(filtered.content).toContain("Please review the totals.");

    await expect(
      extractor.read(context("demo.pdf"), { target: "form", maxBytes: DEFAULT_READ_MAX_BYTES }),
    ).rejects.toMatchObject({ code: "target-not-found" });
    await expect(
      extractor.read(context("demo.pdf"), { target: "annotations", maxBytes: DEFAULT_READ_MAX_BYTES }),
    ).rejects.toMatchObject({ code: "target-not-found" });
  }, 30_000);

  it("reads embedded attachments via openEntry and enforces size/name guards", async () => {
    const attachment = await extractor.openEntry!(context("form-annotations-attachments.pdf"), {
      entry: "attachment:invoice.xml",
      maxBytes: 1024 * 1024,
    });
    expect(attachment.name).toBe("invoice.xml");
    expect(new TextDecoder().decode(attachment.bytes)).toBe("<invoice><id>42</id></invoice>");

    await expect(
      extractor.openEntry!(context("form-annotations-attachments.pdf"), { entry: "attachment:invoice.xml", maxBytes: 8 }),
    ).rejects.toMatchObject({ code: "resource-limit" });

    await expect(
      extractor.openEntry!(context("form-annotations-attachments.pdf"), { entry: "attachment:missing.xml", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "target-not-found" });

    await expect(
      extractor.openEntry!(context("demo.pdf"), { entry: "attachment:invoice.xml", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "target-not-found" });
  }, 30_000);

  it("provides a pure-JS 2D DOMMatrix polyfill for Node runtimes", () => {
    const scope: { DOMMatrix?: unknown } = {};
    installDomMatrixPolyfill(scope as typeof globalThis);
    expect(scope.DOMMatrix).toBe(PureDomMatrix);

    const m = new PureDomMatrix().translate(10, 20).scale(2, 3);
    expect(m.transformPoint({ x: 4, y: 5 })).toEqual({ x: 18, y: 35, z: 0, w: 1 });
    const roundTrip = m.multiply(m.inverse());
    expect(roundTrip.a).toBeCloseTo(1);
    expect(roundTrip.d).toBeCloseTo(1);
    expect(roundTrip.e).toBeCloseTo(0);
    expect(roundTrip.f).toBeCloseTo(0);
  });

  it("bounds annotation scanning when maxPages is set and reports partial results", async () => {
    const getPage = vi.fn(async (pageNumber: number) => ({
      getAnnotations: async () =>
        pageNumber === 2 || pageNumber === 35
          ? [{ subtype: "Text", titleObj: { str: "Reviewer" }, contentsObj: { str: `Note on page ${pageNumber}` } }]
          : [],
      cleanup: vi.fn(),
    }));
    const fakeDoc = { numPages: 50, getPage } as unknown as PDFDocumentProxy;
    const signal = new AbortController().signal;

    const bounded = await readAnnotations(fakeDoc, signal, { maxPages: 20 });
    expect(getPage).toHaveBeenCalledTimes(20);
    expect(bounded.scannedPages).toBe(20);
    expect(bounded.partial).toBe(true);
    expect(bounded.annotations).toEqual([{ page: 2, type: "Text", author: "Reviewer", contents: "Note on page 2" }]);

    getPage.mockClear();
    const full = await readAnnotations(fakeDoc, signal);
    expect(getPage).toHaveBeenCalledTimes(50);
    expect(full.scannedPages).toBe(50);
    expect(full.partial).toBe(false);
    expect(full.annotations).toHaveLength(2);
    expect(full.annotations[1]).toEqual({ page: 35, type: "Text", author: "Reviewer", contents: "Note on page 35" });
  });

  it("rejects all overlapping session calls when a range read fails", async () => {
    // Build a valid 2-page PDF with page objects well outside pdf.js's initial head/tail range chunks
    // so openSession only reads head/tail while reading page:1 and page:2 triggers fresh range reads.
    const pad = `%${"x".repeat(260 * 1024)}\n`;
    const parts = [
      "%PDF-1.4\n",
      "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
      `2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n${pad}`,
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 5 0 R >>\nendobj\n",
      `5 0 obj\n<< /Length 12 >>\nstream\nBT (One) ET\nendstream\nendobj\n${pad}`,
      "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 6 0 R >>\nendobj\n",
      `6 0 obj\n<< /Length 12 >>\nstream\nBT (Two) ET\nendstream\nendobj\n${pad}`,
    ];
    const offsets = new Map<number, number>();
    let body = parts[0];
    const objNums = [1, 2, 3, 5, 4, 6];
    for (let i = 1; i < parts.length; i += 1) {
      offsets.set(objNums[i - 1], body.length);
      body += parts[i];
    }
    const xrefOffset = body.length;
    const xref = [
      `xref\n0 ${objNums.length + 1}`,
      "0000000000 65535 f ",
      ...Array.from({ length: objNums.length }, (_, idx) => `${String(offsets.get(idx + 1)!).padStart(10, "0")} 00000 n `),
      `trailer\n<< /Size ${objNums.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
    ].join("\n");
    const bytes = new TextEncoder().encode(body + xref);
    const backing = createBufferBinarySource(bytes, "concurrent.pdf");

    let failRangeReads = false;
    const flakySource = {
      name: backing.name,
      size: backing.size,
      read(offset: number, length: number, signal?: AbortSignal) {
        if (failRangeReads) {
          return Promise.reject(new Error("simulated range read I/O failure"));
        }
        return backing.read(offset, length, signal);
      },
      readSync(offset: number, target: Uint8Array) {
        return backing.readSync(offset, target);
      },
    };

    const session = await extractor.openSession!({
      source: flakySource,
      file: new File([bytes], "concurrent.pdf"),
      vendor,
      signal: new AbortController().signal,
    });
    try {
      failRangeReads = true;
      const ac = new AbortController();
      const [first, second] = await Promise.allSettled([
        session.read({ target: "page:1", maxBytes: DEFAULT_READ_MAX_BYTES }, ac.signal),
        session.read({ target: "page:2", maxBytes: DEFAULT_READ_MAX_BYTES }, ac.signal),
      ]);
      expect(first.status).toBe("rejected");
      expect(second.status).toBe("rejected");
    } finally {
      await session.dispose();
    }
  }, 15_000);
});

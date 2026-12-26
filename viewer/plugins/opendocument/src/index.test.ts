import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ViewerError } from "@anyfile/viewer-protocol";
import {
  assertReadsWithin,
  createTrackedFile,
  createViewerTestContext,
  expectPreviewReported,
  truncated,
} from "@anyfile/viewer-test";

import { openDocumentViewer } from "./index";
import { probeOpenDocument } from "./probe";

const EXAMPLES = resolve(process.cwd(), "examples");

function loadExample(name: string): File {
  const bytes = new Uint8Array(readFileSync(resolve(EXAMPLES, name)));
  return new File([bytes], name);
}

function zipFile(name: string, entries: Record<string, string | Uint8Array>, level: 0 | 6 = 6): File {
  const input: Record<string, Uint8Array | [Uint8Array, { level: 0 | 6 }]> = {};
  for (const [key, val] of Object.entries(entries)) {
    const bytes = typeof val === "string" ? strToU8(val) : val;
    input[key] = key === "mimetype" ? [bytes, { level: 0 }] : [bytes, { level }];
  }
  const archive = zipSync(input);
  return new File([archive.slice()], name);
}

describe("opendocument probe", () => {
  it("recognizes real .odt and .odp samples with bounded reads", async () => {
    for (const name of ["sample.odt", "sample.odp"]) {
      const bytes = new Uint8Array(readFileSync(resolve(EXAMPLES, name)));
      const tracked = createTrackedFile(bytes, name);
      const level = await probeOpenDocument({ file: tracked.file, signal: new AbortController().signal });
      expect(level).toBe(3);
      assertReadsWithin(tracked.reads, [{ start: 0, end: bytes.byteLength }]);
    }
  });

  it("supports extensionless magic detection via leading mimetype", async () => {
    const odtBytes = new Uint8Array(readFileSync(resolve(EXAMPLES, "sample.odt")));
    const level = await probeOpenDocument({
      file: new File([odtBytes], "unknown.bin"),
      signal: new AbortController().signal,
    });
    expect(level).toBe(3);
  });

  it("rejects .ods spreadsheets, plain zips, and non-zip files", async () => {
    const signal = new AbortController().signal;
    const ods = zipFile("sheet.odt", {
      mimetype: "application/vnd.oasis.opendocument.spreadsheet",
      "content.xml": "<office:document-content/>",
    });
    expect(await probeOpenDocument({ file: ods, signal })).toBe(0);

    const genericZip = zipFile("disguised.odt", { "readme.txt": "hello" });
    expect(await probeOpenDocument({ file: genericZip, signal })).toBe(0);

    const plainText = new File(["not a zip"], "corrupt.odp");
    expect(await probeOpenDocument({ file: plainText, signal })).toBe(0);

    const cut = new File([truncated(new Uint8Array(readFileSync(resolve(EXAMPLES, "sample.odt"))), 64).slice()], "truncated.odt");
    expect(await probeOpenDocument({ file: cut, signal })).toBe(0);
  });
});

describe("opendocument viewer", () => {
  it("renders a real .odt document with outline, formatting, table, notes, comments, and images", async () => {
    const test = createViewerTestContext(loadExample("sample.odt"));
    const controller = await openDocumentViewer.open(test.context);

    expectPreviewReported(test, ["static"]);
    const text = test.container.textContent ?? "";
    expect(text).toContain("Quarterly Architecture Brief");
    expect(text).toContain("Executive Summary");
    expect(text).toContain("sensitive files");
    expect(text).toContain("zero server uploads");
    expect(text).toContain("Format Comparison");
    expect(text).toContain("OASIS OpenDocument Format v1.2");
    expect(text).toContain("Verified offline parsing budget.");
    expect(text).toContain("Anyfile Architecture Brief");

    expect(test.container.querySelector("strong")?.textContent).toBeTruthy();
    expect(test.container.querySelector("table")).not.toBeNull();
    expect(test.container.querySelectorAll("img").length).toBeGreaterThanOrEqual(1);
    const link = test.container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://example.org/odf");
    expect(link?.getAttribute("rel")).toBe("noreferrer noopener");

    await controller.dispose();
    await controller.dispose();
    expect(test.container.childElementCount).toBe(0);
  });

  it("renders a real .odp presentation with slides, speaker notes, comments, table, and images", async () => {
    const test = createViewerTestContext(loadExample("sample.odp"));
    const controller = await openDocumentViewer.open(test.context);

    expectPreviewReported(test, ["static"]);
    const text = test.container.textContent ?? "";
    expect(text).toContain("Product Roadmap Deck");
    expect(text).toContain("OpenDocument Local Viewer");
    expect(text).toContain("Core Capabilities");
    expect(text).toContain("Support Matrix");
    expect(text).toContain("Welcome everyone and highlight zero-upload privacy.");
    expect(text).toContain("Add performance benchmark numbers before keynote.");
    expect(test.container.querySelectorAll("article.anyfile-odf__slide").length).toBe(3);
    expect(test.container.querySelectorAll("img").length).toBeGreaterThanOrEqual(1);

    await controller.dispose();
    expect(test.container.childElementCount).toBe(0);
  });

  it("rejects encrypted, corrupt, truncated, and oversized inputs without DOM leakage", async () => {
    const encrypted = zipFile("secret.odt", {
      mimetype: "application/vnd.oasis.opendocument.text",
      "META-INF/manifest.xml": `<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml"><manifest:encryption-data/></manifest:file-entry></manifest:manifest>`,
      "content.xml": "encrypted-bytes",
    });
    const encCtx = createViewerTestContext(encrypted);
    await expect(openDocumentViewer.open(encCtx.context)).rejects.toMatchObject({
      name: "ViewerError",
      code: "open-failed",
    });
    expect(encCtx.container.childElementCount).toBe(0);

    const corruptCtx = createViewerTestContext(new File(["bad data"], "corrupt.odt"));
    await expect(openDocumentViewer.open(corruptCtx.context)).rejects.toMatchObject({
      name: "ViewerError",
      code: "invalid-file",
    });
    expect(corruptCtx.container.childElementCount).toBe(0);

    const hugeFile = Object.defineProperty(new File(["x"], "huge.odt"), "size", { value: 200 * 1024 * 1024 });
    const hugeCtx = createViewerTestContext(hugeFile);
    await expect(openDocumentViewer.open(hugeCtx.context)).rejects.toBeInstanceOf(ViewerError);
    await expect(openDocumentViewer.open(hugeCtx.context)).rejects.toMatchObject({ code: "resource-limit" });
    expect(hugeCtx.container.childElementCount).toBe(0);
  });

  it("honors abort during open and active lifecycle", async () => {
    const preAborted = createViewerTestContext(loadExample("sample.odt"));
    preAborted.abortController.abort();
    await expect(openDocumentViewer.open(preAborted.context)).rejects.toMatchObject({ name: "AbortError" });
    expect(preAborted.container.childElementCount).toBe(0);

    const active = createViewerTestContext(loadExample("sample.odp"));
    const controller = await openDocumentViewer.open(active.context);
    active.abortController.abort();
    expect(active.container.childElementCount).toBe(0);
    await controller.dispose();
  });
});

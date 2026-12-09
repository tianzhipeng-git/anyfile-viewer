// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function exampleContext(name: string): ExtractContext {
  const filePath = resolve(EXAMPLES, name);
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([new Uint8Array(bytes)], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("legacy-office ./extract", () => {
  it(
    "passes extractor compliance on real DOC, RTF, and PPT samples",
    { timeout: 60_000 },
    async () => {
      await assertExtractorCompliance(extractor, [
        {
          name: "sample-doc.doc",
          filePath: resolve(EXAMPLES, "sample-doc.doc"),
          invalidBytes: new TextEncoder().encode("not a doc"),
        },
        {
          name: "rich-textutil.rtf",
          filePath: resolve(EXAMPLES, "rich-textutil.rtf"),
          invalidBytes: new TextEncoder().encode("not an rtf"),
        },
        {
          name: "sample-show.ppt",
          filePath: resolve(EXAMPLES, "sample-show.ppt"),
          invalidBytes: new TextEncoder().encode("not a ppt"),
        },
      ]);
    },
  );

  it("extracts metadata and Markdown from a Word 97 document", async () => {
    const ctx = exampleContext("sample-doc.doc");
    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata).toMatchObject({
      title: "Test Document",
      author: "Nick Burch",
      subject: "This is a sample document",
      keywords: "Testing Sample",
      format: "doc",
    });
    expect(Number(inspected.metadata.paragraphCount)).toBeGreaterThan(0);

    const result = await extractor.read(ctx, { maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(result.contentType).toBe("markdown");
    expect(result.content).toContain("# Test Document");
    expect(result.content).toContain("I am a test document");
    expect(result.content).toContain("This is page two");
  });

  it("builds a heading outline for a document with headings", async () => {
    const ctx = exampleContext("lists.doc");
    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata).toMatchObject({ format: "doc" });
    expect(Number(inspected.metadata.headingCount)).toBeGreaterThan(0);

    const ids = inspected.targets.map((t) => t.id);
    expect(ids).toContain("document");
    expect(ids).toContain("outline");
    expect(ids).toContain("section:1");

    const outline = await extractor.read(ctx, { target: "outline", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(outline.content).toContain("(`section:1`)");

    const section = await extractor.read(ctx, { target: "section:1", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(section.content).toContain("# Heading Level 1");
  });

  it("extracts a table target from an RTF document", async () => {
    const ctx = exampleContext("rich-textutil.rtf");
    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata).toMatchObject({ format: "rtf", tableCount: 1 });
    expect(inspected.targets.map((t) => t.id)).toContain("table:1");

    const table = await extractor.read(ctx, { target: "table:1", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(table.content).toContain("| Column A | Column B |");
    expect(table.content).toContain("| Alpha | 100 |");
  });

  it("extracts slides, titles, and speaker notes from a PowerPoint presentation", async () => {
    const ctx = exampleContext("sample-show.ppt");
    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata).toMatchObject({ format: "ppt" });
    expect(Number(inspected.metadata.slideCount)).toBeGreaterThan(0);

    const ids = inspected.targets.map((t) => t.id);
    expect(ids).toContain("document");
    expect(ids).toContain("outline");
    expect(ids).toContain("slide:1");

    const full = await extractor.read(ctx, { maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(full.content).toContain("## Slide 1");
    expect(full.content).toContain("**Notes**");

    const slide1 = await extractor.read(ctx, { target: "slide:1", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(slide1.content).toContain("## Slide 1");
  });

  it("rejects an unknown target with target-not-found", async () => {
    const ctx = exampleContext("sample-doc.doc");
    await expect(extractor.read(ctx, { target: "slide:99", maxBytes: DEFAULT_READ_MAX_BYTES })).rejects.toMatchObject({
      code: "target-not-found",
    });
  });

  it("rejects encrypted documents with an invalid-file error", async () => {
    const ctx = exampleContext("unsupported-encrypted.doc");
    await expect(extractor.inspect(ctx)).rejects.toMatchObject({ code: "invalid-file" });
  });

  it("range-reads CFBF sectors via source.readSync without calling full-file source.read", async () => {
    const base = exampleContext("sample-doc.doc");
    let asyncReadCalls = 0;
    let syncReadCalls = 0;
    const inspected = await extractor.inspect({
      ...base,
      source: {
        name: base.source.name,
        size: base.source.size,
        filePath: base.source.filePath,
        async read(offset, length, signal) {
          asyncReadCalls += 1;
          return base.source.read(offset, length, signal);
        },
        readSync(offset, target) {
          syncReadCalls += 1;
          return base.source.readSync(offset, target);
        },
      },
    });
    expect(inspected.metadata).toMatchObject({ format: "doc" });
    expect(asyncReadCalls).toBe(0);
    expect(syncReadCalls).toBeGreaterThan(0);
  });
});

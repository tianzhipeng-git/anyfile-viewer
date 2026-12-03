// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";
import { DEFAULT_READ_MAX_BYTES, type ExtractContext } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");

function context(name: string): ExtractContext {
  const filePath = resolve(EXAMPLES, name);
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes], name),
    vendor: createNodeVendorAssets(),
    signal: new AbortController().signal,
  };
}

describe("mobi ./extract", () => {
  it("passes extractor compliance on the real MOBI/KF8/PalmDOC samples", { timeout: 60_000 }, async () => {
    await assertExtractorCompliance(extractor, [
      { name: "mobi7.mobi", filePath: resolve(EXAMPLES, "mobi7.mobi"), invalidBytes: new TextEncoder().encode("Palm Database|not a book|garbage"), filter: "Paragraph 0" },
      { name: "kf8.azw3", filePath: resolve(EXAMPLES, "kf8.azw3"), targetId: "chapter:2" },
      { name: "joint.mobi", filePath: resolve(EXAMPLES, "joint.mobi") },
      { name: "palmdoc.pdb", filePath: resolve(EXAMPLES, "palmdoc.pdb") },
    ]);
  });

  it("reports title, author, chapters and the TOC", { timeout: 30_000 }, async () => {
    const mobi7 = await extractor.inspect(context("mobi7.mobi"));
    expect(mobi7.metadata).toMatchObject({ title: "Local reading fixture", authors: ["Anyfile tests"], chapterCount: 1 });
    expect(mobi7.targets[0]).toEqual({ id: "chapter:1", title: "Chapter 1", kind: "chapter" });

    const kf8 = await extractor.inspect(context("kf8.azw3"));
    expect(kf8.metadata).toMatchObject({ chapterCount: 6 });
    expect(kf8.metadata.toc).toContainEqual({ label: "Chapter 6", chapter: 6 });
    expect(kf8.targets).toHaveLength(6);
  });

  it("reads chapters as clean Markdown without markup", { timeout: 30_000 }, async () => {
    const chapter = await extractor.read(context("kf8.azw3"), { target: "chapter:1", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(chapter.content.startsWith("## Chapter 1: Chapter 1\n\n")).toBe(true);
    expect(chapter.content).toContain("Original local reading fixture.");
    expect(chapter.content).not.toMatch(/<[a-z]|iVBOR/i);

    const book = await extractor.read(context("mobi7.mobi"), { maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(book.content.startsWith("# Local reading fixture\n\n- **Author**: Anyfile tests")).toBe(true);
  });

  it("extracts plain PalmDOC text", { timeout: 30_000 }, async () => {
    const book = await extractor.read(context("palmdoc.pdb"), { maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(book.content).toContain("PalmDOC chapter Local text and café.");
  });
});

// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function contextFromBytes(bytes: Uint8Array, name: string, filePath?: string): ExtractContext {
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([new Uint8Array(bytes)], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

function exampleContext(name: string): ExtractContext {
  const filePath = resolve(EXAMPLES, name);
  return contextFromBytes(new Uint8Array(readFileSync(filePath)), name, filePath);
}

describe("powerpoint ./extract", () => {
  it("passes extractor compliance on the real demo.pptx sample", { timeout: 30_000 }, async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "demo.pptx",
        filePath: resolve(EXAMPLES, "demo.pptx"),
        invalidBytes: new TextEncoder().encode("not a pptx"),
        targetId: "slide:2",
        filter: "latency",
      },
    ]);
  });

  it("inspects metadata, slide order, notes, tables, and comments", async () => {
    const inspected = await extractor.inspect(exampleContext("demo.pptx"));
    expect(inspected.metadata).toMatchObject({
      title: "Quarterly Product Review",
      author: "Anyfile Team",
      subject: "Q4 Planning",
      slideCount: 3,
      slideSize: "13.33 × 7.5 in",
      notesCount: 3,
      tableCount: 1,
      commentCount: 1,
    });
    expect(inspected.targets).toEqual([
      { id: "slide:1", title: "Slide 1: Quarterly Product Review", kind: "slide", size: 2 },
      { id: "slide:2", title: "Slide 2: Key Milestones", kind: "slide", size: 3 },
      { id: "slide:3", title: "Slide 3: Next Steps", kind: "slide", size: 3 },
    ]);
  });

  it("reads slides with bullets, tables, speaker notes, links, and comments", async () => {
    const ctx = exampleContext("demo.pptx");

    const slide2 = await extractor.read(ctx, { target: "slide:2", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(slide2.content).toContain("## Slide 2: Key Milestones");
    expect(slide2.content).toContain("- Shipped offline document viewer");
    expect(slide2.content).toContain("  - Added DOCX and PPTX structured extraction");
    expect(slide2.content).toContain("| Metric | Q3 | Q4 |");
    expect(slide2.content).toContain("| Median open time | 210ms | 125ms |");
    expect(slide2.content).toContain("### Speaker notes");
    expect(slide2.content).toContain("Walk through the latency reduction numbers in detail.");
    expect(slide2.content).not.toContain("## Slide 1:");

    const slide3 = await extractor.read(ctx, { target: "slide:3", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(slide3.content).toContain("[Project Roadmap](https://example.com/roadmap)");
    expect(slide3.content).toContain("### Comments");
    expect(slide3.content).toContain("Alice Reviewer");
    expect(slide3.content).toContain("Please highlight the 125ms latency target during Q&A.");

    const full = await extractor.read(ctx, { maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(full.content).toContain("# Quarterly Product Review");
    expect(full.content.indexOf("## Slide 1:")).toBeLessThan(full.content.indexOf("## Slide 2:"));
    expect(full.content.indexOf("## Slide 2:")).toBeLessThan(full.content.indexOf("## Slide 3:"));
  });

  it("inspects the .ppsx slideshow sample the same way as .pptx", async () => {
    const inspected = await extractor.inspect(exampleContext("demo.ppsx"));
    expect(inspected.metadata).toMatchObject({
      title: "Quarterly Product Review",
      slideCount: 3,
    });
    expect(inspected.targets.map(({ id }) => id)).toEqual(["slide:1", "slide:2", "slide:3"]);
  });

  it("maps OLE2 encrypted PPTX packages to encrypted-file", async () => {
    const marker = "EncryptedPackage";
    const payload = new Uint8Array(64);
    payload.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    for (let i = 0; i < marker.length; i += 1) {
      payload[16 + i * 2] = marker.charCodeAt(i);
    }
    await expect(extractor.inspect(contextFromBytes(payload, "locked.pptx"))).rejects.toMatchObject({
      code: "encrypted-file",
    });
  });
});

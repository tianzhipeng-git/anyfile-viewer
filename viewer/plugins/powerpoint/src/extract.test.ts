// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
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

  it("lists embedded media and objects as targets and reads them via openEntry", async () => {
    const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
    const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
    const REL = "http://schemas.openxmlformats.org/package/2006/relationships";
    const image = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]);
    const workbook = strToU8("PK\x03\x04-deck-workbook");
    const bytes = zipSync({
      "[Content_Types].xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`,
      ),
      "_rels/.rels": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${REL}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`,
      ),
      "ppt/presentation.xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:p="${P}"><p:sldIdLst><p:sldId id="256" r:id="rId2" xmlns:r="${R}"/></p:sldIdLst></p:presentation>`,
      ),
      "ppt/_rels/presentation.xml.rels": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${REL}"><Relationship Id="rId2" Type="${R}/slide" Target="slides/slide1.xml"/></Relationships>`,
      ),
      "ppt/slides/slide1.xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="${P}" xmlns:a="${A}"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Deck with media</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
      ),
      "ppt/media/image1.png": image,
      "ppt/embeddings/Microsoft_Excel_Sheet1.xlsx": workbook,
    });

    const ctx = contextFromBytes(bytes, "embedded.pptx");
    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata.embeddedFileCount).toBe(2);
    expect(inspected.targets).toEqual([
      { id: "slide:1", title: "Slide 1: Deck with media", kind: "slide", size: 1 },
      { id: "entry:ppt/media/image1.png", title: "ppt/media/image1.png", kind: "entry", size: image.byteLength },
      {
        id: "entry:ppt/embeddings/Microsoft_Excel_Sheet1.xlsx",
        title: "ppt/embeddings/Microsoft_Excel_Sheet1.xlsx",
        kind: "entry",
        size: workbook.byteLength,
      },
    ]);

    const opened = await extractor.openEntry!(ctx, { entry: "entry:ppt/media/image1.png", maxBytes: 1024 });
    expect(opened.name).toBe("image1.png");
    expect(Array.from(opened.bytes)).toEqual(Array.from(image));

    const byBasename = await extractor.openEntry!(ctx, { entry: "Microsoft_Excel_Sheet1.xlsx", maxBytes: 1024 });
    expect(byBasename.bytes.byteLength).toBe(workbook.byteLength);

    await expect(extractor.openEntry!(ctx, { entry: "entry:ppt/media/image1.png", maxBytes: 3 })).rejects.toMatchObject({
      code: "resource-limit",
    });
    await expect(extractor.openEntry!(ctx, { entry: "entry:ppt/media/missing.png", maxBytes: 1024 })).rejects.toMatchObject({
      code: "target-not-found",
    });
  });
});

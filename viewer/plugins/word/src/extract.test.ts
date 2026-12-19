// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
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

function buildRichDocx(): Uint8Array {
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const REL = "http://schemas.openxmlformats.org/package/2006/relationships";

  return zipSync({
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${REL}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    ),
    "docProps/core.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Design Spec</dc:title><dc:creator>Ada Lovelace</dc:creator><dc:subject>Architecture</dc:subject></cp:coreProperties>`,
    ),
    "word/_rels/document.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${REL}">
        <Relationship Id="rIdStyles" Type="${R}/styles" Target="styles.xml"/>
        <Relationship Id="rIdNum" Type="${R}/numbering" Target="numbering.xml"/>
        <Relationship Id="rIdComments" Type="${R}/comments" Target="comments.xml"/>
        <Relationship Id="rIdFootnotes" Type="${R}/footnotes" Target="footnotes.xml"/>
        <Relationship Id="rIdHeader" Type="${R}/header" Target="header1.xml"/>
        <Relationship Id="rIdSafe" Type="${R}/hyperlink" Target="https://example.com/spec" TargetMode="External"/>
        <Relationship Id="rIdUnsafe" Type="${R}/hyperlink" Target="javascript:alert(1)" TargetMode="External"/>
      </Relationships>`,
    ),
    "word/styles.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="${W}">
        <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
        <w:style w:type="paragraph" w:styleId="CustomH2"><w:name w:val="Section Subheading"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>
      </w:styles>`,
    ),
    "word/numbering.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="${W}">
        <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>
        <w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>
        <w:num w:numId="10"><w:abstractNumId w:val="1"/></w:num>
        <w:num w:numId="20"><w:abstractNumId w:val="2"/></w:num>
      </w:numbering>`,
    ),
    "word/document.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Overview</w:t></w:r></w:p>
        <w:p>
          <w:r><w:t>Read the </w:t></w:r>
          <w:hyperlink r:id="rIdSafe"><w:r><w:t>Spec Link</w:t></w:r></w:hyperlink>
          <w:r><w:t> and </w:t></w:r>
          <w:hyperlink r:id="rIdUnsafe"><w:r><w:t>Unsafe Label</w:t></w:r></w:hyperlink>
          <w:ins w:id="1"><w:r><w:t> kept</w:t></w:r></w:ins>
          <w:del w:id="2"><w:r><w:delText> removed</w:delText></w:r></w:del>
          <w:r><w:footnoteReference w:id="1"/></w:r>
          <w:r><w:commentReference w:id="5"/></w:r>
        </w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="10"/></w:numPr></w:pPr><w:r><w:t>Bullet item</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="20"/></w:numPr></w:pPr><w:r><w:t>Numbered step</w:t></w:r></w:p>
        <w:p><w:pPr><w:pStyle w:val="CustomH2"/></w:pPr><w:r><w:t>Metrics</w:t></w:r></w:p>
        <w:tbl>
          <w:tr><w:tc><w:p><w:r><w:t>Name</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Value</w:t></w:r></w:p></w:tc></w:tr>
          <w:tr><w:tc><w:p><w:r><w:t>Latency</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>12ms</w:t></w:r></w:p></w:tc></w:tr>
        </w:tbl>
      </w:body></w:document>`,
    ),
    "word/comments.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:comments xmlns:w="${W}"><w:comment w:id="5" w:author="Grace Hopper" w:date="2026-01-10T08:00:00Z"><w:p><w:r><w:t>Clarify latency target.</w:t></w:r></w:p></w:comment></w:comments>`,
    ),
    "word/footnotes.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:footnotes xmlns:w="${W}"><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:t>---</w:t></w:r></w:p></w:footnote><w:footnote w:id="1"><w:p><w:r><w:t>Measured locally on cold start.</w:t></w:r></w:p></w:footnote></w:footnotes>`,
    ),
    "word/header1.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:hdr xmlns:w="${W}"><w:p><w:r><w:t>Confidential Draft</w:t></w:r></w:p></w:hdr>`,
    ),
  });
}

describe("word ./extract", () => {
  it("passes extractor compliance on the real demo.docx sample", { timeout: 30_000 }, async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "demo.docx",
        filePath: resolve(EXAMPLES, "demo.docx"),
        invalidBytes: new TextEncoder().encode("not a docx"),
        filter: "python-docx",
      },
    ]);
  });

  it("extracts metadata and readable Markdown from demo.docx", async () => {
    const ctx = exampleContext("demo.docx");
    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata).toMatchObject({
      author: "python-docx",
      description: "generated by python-docx",
      tableCount: 1,
    });
    expect(Number(inspected.metadata.paragraphCount)).toBeGreaterThan(0);
    expect(inspected.targets.map((t) => t.id)).toContain("document");
    expect(inspected.targets.map((t) => t.id)).toContain("table:1");

    const result = await extractor.read(ctx, { maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(result.contentType).toBe("markdown");
    expect(result.content).toContain("DOCX 格式技术说明与架构解析");
    expect(result.content).toContain("| 路径 / 文件名 | 功能说明 |");
    expect(result.content).toContain("| word/document.xml |");
  });

  it("extracts headings, outline, sections, lists, tables, links, comments, footnotes, and headers", async () => {
    const ctx = contextFromBytes(buildRichDocx(), "spec.docx");
    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata).toMatchObject({
      title: "Design Spec",
      author: "Ada Lovelace",
      subject: "Architecture",
      headingCount: 2,
      tableCount: 1,
      commentCount: 1,
      footnoteCount: 1,
    });
    expect(inspected.targets.map((t) => t.id)).toEqual([
      "document",
      "outline",
      "section:1",
      "section:2",
      "table:1",
      "comments",
      "footnotes",
      "headers-footers",
    ]);

    const full = await extractor.read(ctx, { maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(full.content).toContain("# Design Spec");
    expect(full.content).toContain("# Overview");
    expect(full.content).toContain("[Spec Link](https://example.com/spec)");
    expect(full.content).toContain("Unsafe Label");
    expect(full.content).not.toContain("javascript:alert");
    expect(full.content).toContain("kept");
    expect(full.content).not.toContain("removed");
    expect(full.content).toContain("- Bullet item");
    expect(full.content).toContain("1. Numbered step");
    expect(full.content).toContain("## Metrics");
    expect(full.content).toContain("| Name | Value |");
    expect(full.content).toContain("| Latency | 12ms |");
    expect(full.content).toContain("Grace Hopper");
    expect(full.content).toContain("Clarify latency target.");
    expect(full.content).toContain("Measured locally on cold start.");

    const outline = await extractor.read(ctx, { target: "outline", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(outline.content).toContain("- Overview (`section:1`)");
    expect(outline.content).toContain("  - Metrics (`section:2`)");

    const section2 = await extractor.read(ctx, { target: "section:2", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(section2.content).toContain("## Metrics");
    expect(section2.content).toContain("| Latency | 12ms |");
    expect(section2.content).not.toContain("# Overview");

    const table1 = await extractor.read(ctx, { target: "table:1", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(table1.content).toContain("| Name | Value |");

    const comments = await extractor.read(ctx, { target: "comments", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(comments.content).toContain("Clarify latency target.");

    const headers = await extractor.read(ctx, { target: "headers-footers", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(headers.content).toContain("Header: Confidential Draft");
  });

  it("maps OLE2 encrypted OOXML packages to encrypted-file", async () => {
    const marker = "EncryptedPackage";
    const payload = new Uint8Array(64);
    payload.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    for (let i = 0; i < marker.length; i += 1) {
      payload[16 + i * 2] = marker.charCodeAt(i);
    }
    await expect(extractor.inspect(contextFromBytes(payload, "locked.docx"))).rejects.toMatchObject({
      code: "encrypted-file",
    });
  });

  it("extracts a DOCX containing an unread >32 MiB embedded media entry", async () => {
    const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const REL = "http://schemas.openxmlformats.org/package/2006/relationships";
    const bytes = zipSync({
      "[Content_Types].xml": [
        strToU8(
          `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`,
        ),
        { level: 0 },
      ],
      "_rels/.rels": [
        strToU8(
          `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${REL}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
        ),
        { level: 0 },
      ],
      "word/document.xml": [
        strToU8(
          `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>Hello with large video</w:t></w:r></w:p></w:body></w:document>`,
        ),
        { level: 0 },
      ],
      "word/media/video1.mp4": [new Uint8Array(33 * 1024 * 1024), { level: 0 }],
    });

    const ctx = contextFromBytes(bytes, "with-video.docx");
    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata.paragraphCount).toBe(1);
    const result = await extractor.read(ctx, { maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(result.content).toContain("Hello with large video");
  });

  it("lists embedded media and objects as targets and reads them via openEntry", async () => {
    const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const REL = "http://schemas.openxmlformats.org/package/2006/relationships";
    const image = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const sheet = strToU8("PK\x03\x04-embedded-workbook");
    const bytes = zipSync({
      "[Content_Types].xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`,
      ),
      "_rels/.rels": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${REL}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
      ),
      "word/document.xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>Embedded report</w:t></w:r></w:p></w:body></w:document>`,
      ),
      "word/media/image1.png": image,
      "word/embeddings/oleObject1.bin": sheet,
    });

    const ctx = contextFromBytes(bytes, "embedded.docx");
    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata.embeddedFileCount).toBe(2);
    expect(inspected.targets.filter((t) => t.kind === "entry")).toEqual([
      { id: "entry:word/media/image1.png", title: "word/media/image1.png", kind: "entry", size: image.byteLength },
      { id: "entry:word/embeddings/oleObject1.bin", title: "word/embeddings/oleObject1.bin", kind: "entry", size: sheet.byteLength },
    ]);

    const openedImage = await extractor.openEntry!(ctx, { entry: "entry:word/media/image1.png", maxBytes: 1024 });
    expect(openedImage.name).toBe("image1.png");
    expect(Array.from(openedImage.bytes)).toEqual(Array.from(image));

    const byBarePath = await extractor.openEntry!(ctx, { entry: "word/embeddings/oleObject1.bin", maxBytes: 1024 });
    expect(byBarePath.bytes.byteLength).toBe(sheet.byteLength);
    const byBasename = await extractor.openEntry!(ctx, { entry: "oleObject1.bin", maxBytes: 1024 });
    expect(byBasename.name).toBe("oleObject1.bin");

    await expect(extractor.openEntry!(ctx, { entry: "entry:word/media/image1.png", maxBytes: 4 })).rejects.toMatchObject({
      code: "resource-limit",
    });
    await expect(extractor.openEntry!(ctx, { entry: "entry:word/media/missing.png", maxBytes: 1024 })).rejects.toMatchObject({
      code: "target-not-found",
    });
  });
});

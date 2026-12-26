// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { DEFAULT_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function contextFromBytes(bytes: Uint8Array, name: string, filePath?: string): ExtractContext {
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes.slice()], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

function exampleContext(name: string): ExtractContext {
  const filePath = resolve(EXAMPLES, name);
  return contextFromBytes(new Uint8Array(readFileSync(filePath)), name, filePath);
}

describe("opendocument extractor compliance", () => {
  it("passes extractor compliance on real .odt and .odp samples", { timeout: 30_000 }, async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "sample.odt",
        filePath: resolve(EXAMPLES, "sample.odt"),
        invalidBytes: new TextEncoder().encode("not an odt"),
        filter: "Executive",
      },
      {
        name: "sample.odp",
        filePath: resolve(EXAMPLES, "sample.odp"),
        invalidBytes: new TextEncoder().encode("not an odp"),
        filter: "Capabilities",
      },
    ]);
  });
});

describe("opendocument extractor behavior", () => {
  it("extracts ODT metadata, sections, tables, notes, comments, headers/footers, and embedded images", async () => {
    const ctx = exampleContext("sample.odt");
    const info = await extractor.inspect(ctx);

    expect(info.metadata.format).toBe("odt");
    expect(info.metadata.title).toBe("Quarterly Architecture Brief");
    expect(info.metadata.author).toBe("Anyfile Contributors");
    expect(info.metadata.headingCount).toBe(3);
    expect(info.metadata.tableCount).toBe(1);
    expect(info.metadata.footnoteCount).toBe(1);
    expect(info.metadata.commentCount).toBe(1);
    expect(info.metadata.imageCount).toBe(1);

    const targetIds = info.targets.map((t) => t.id);
    expect(targetIds).toEqual(
      expect.arrayContaining(["document", "outline", "section:1", "section:2", "section:3", "table:1", "footnotes", "comments", "headers-footers"]),
    );
    const entryTarget = info.targets.find((t) => t.kind === "entry");
    expect(entryTarget).toBeDefined();

    const doc = await extractor.read(ctx, { target: "document", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(doc.content).toContain("# Executive Summary");
    expect(doc.content).toContain("[the ODF specification](https://example.org/odf)");
    expect(doc.content).toContain("OASIS OpenDocument Format v1.2");
    expect(doc.content).toContain("Verified offline parsing budget.");

    const table = await extractor.read(ctx, { target: "table:1", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(table.content).toContain("| Extension | Category | Primary XML |");
    expect(table.content).toContain("| .odt | Text Document | office:text |");

    const extracted = await extractor.openEntry!(ctx, { entry: entryTarget!.id, maxBytes: 1024 * 1024 });
    expect(extracted.bytes[0]).toBe(0x89);
    expect(extracted.bytes[1]).toBe(0x50);
  });

  it("extracts ODP slides, speaker notes, comments, tables, and embedded images", async () => {
    const ctx = exampleContext("sample.odp");
    const info = await extractor.inspect(ctx);

    expect(info.metadata.format).toBe("odp");
    expect(info.metadata.title).toBe("Product Roadmap Deck");
    expect(info.metadata.slideCount).toBe(3);
    expect(info.metadata.slideSize).toBe("28cm × 15.75cm");
    expect(info.metadata.notesCount).toBe(2);
    expect(info.metadata.tableCount).toBe(1);
    expect(info.metadata.commentCount).toBe(1);

    const slide2 = await extractor.read(ctx, { target: "slide:2", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(slide2.content).toContain("Core Capabilities");
    expect(slide2.content).toContain("Structured slide cards with speaker notes");
    expect(slide2.content).toContain("### Speaker notes");
    expect(slide2.content).toContain("Walk through both Web and Agent extraction flows.");
    expect(slide2.content).toContain("### Comments");
    expect(slide2.content).toContain("Design Lead");

    const slide3 = await extractor.read(ctx, { target: "slide:3", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(slide3.content).toContain("| Feature | Status |");
    expect(slide3.content).toContain("| Speaker Notes | Supported |");

    const entryTarget = info.targets.find((t) => t.kind === "entry");
    expect(entryTarget).toBeDefined();
    const extracted = await extractor.openEntry!(ctx, { entry: entryTarget!.id, maxBytes: 1024 * 1024 });
    expect(extracted.bytes[0]).toBe(0x89);
  });

  it("reports encrypted-file on password-protected ODF manifests", async () => {
    const bytes = zipSync({
      mimetype: [strToU8("application/vnd.oasis.opendocument.text"), { level: 0 }],
      "META-INF/manifest.xml": strToU8(
        `<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml"><manifest:encryption-data/></manifest:file-entry></manifest:manifest>`,
      ),
      "content.xml": strToU8("ciphertext"),
    });
    const ctx = contextFromBytes(bytes, "locked.odt");
    await expect(extractor.inspect(ctx)).rejects.toMatchObject({
      name: "AgentError",
      code: "encrypted-file",
    });
  });
});

// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AgentError, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import cad2dExtractor from "./extract";

const SAMPLE_DXF = resolve(__dirname, "../examples/sample.dxf");
const SAMPLE_BINARY_DXF = resolve(__dirname, "../examples/sample-binary.dxf");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function makeContext(bytes: Uint8Array, name = "drawing.dxf"): ExtractContext {
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([bytes.slice()], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

const SYNTHETIC_DXF = [
  "0", "SECTION",
  "2", "HEADER",
  "9", "$ACADVER", "1", "AC1032",
  "9", "$INSUNITS", "70", "4",
  "0", "ENDSEC",
  "0", "SECTION",
  "2", "TABLES",
  "0", "TABLE", "2", "LAYER", "70", "3",
  "0", "LAYER", "2", "0", "70", "0", "62", "7",
  "0", "LAYER", "2", "WALLS", "70", "0", "62", "1",
  "0", "LAYER", "2", "NOTES", "70", "1", "62", "3",
  "0", "ENDTAB",
  "0", "ENDSEC",
  "0", "SECTION",
  "2", "BLOCKS",
  "0", "BLOCK", "8", "0", "2", "DOOR", "70", "0", "10", "1", "20", "2", "30", "0",
  "0", "LINE", "8", "0", "10", "1", "20", "2", "11", "4", "21", "2",
  "0", "ENDBLK",
  "0", "ENDSEC",
  "0", "SECTION",
  "2", "ENTITIES",
  "0", "LINE", "8", "WALLS", "10", "0", "20", "0", "11", "100", "21", "0",
  "0", "INSERT", "8", "WALLS", "2", "DOOR", "10", "10", "20", "20", "41", "1", "42", "1", "50", "0",
  "0", "TEXT", "8", "NOTES", "10", "5", "20", "15", "40", "3.5", "1", "Main Entry",
  "0", "MTEXT", "8", "NOTES", "10", "25", "20", "30", "40", "2.5", "1", "{\\fArial|b1;Room 101\\PFloor 1}",
  "0", "ENDSEC",
  "0", "EOF",
].join("\n");

describe("cad-2d Agent extractor", () => {
  it("passes extractor compliance on ASCII and Binary DXF samples", async () => {
    await assertExtractorCompliance(cad2dExtractor, [
      {
        name: "sample.dxf",
        filePath: SAMPLE_DXF,
        invalidBytes: new TextEncoder().encode("not a dxf file"),
        filter: "WALLS",
        smallMaxBytes: 180,
      },
      {
        name: "sample-binary.dxf",
        filePath: SAMPLE_BINARY_DXF,
        invalidBytes: new Uint8Array([...new TextEncoder().encode("AutoCAD Binary DXF\r\n"), 0x1a, 0x00]),
        filter: "WALLS",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts header, layers, entities, texts, blocks, and per-layer views from synthetic DXF", async () => {
    const ctx = makeContext(new TextEncoder().encode(SYNTHETIC_DXF), "floorplan.dxf");
    const inspected = await cad2dExtractor.inspect(ctx);

    expect(inspected.metadata.format).toBe("dxf");
    expect(inspected.metadata.acadVersion).toBe("AC1032");
    expect(inspected.metadata.units).toBe("millimeters");
    expect(inspected.metadata.layerCount).toBe(3);
    expect(inspected.metadata.blockCount).toBe(1);
    expect(inspected.metadata.entityCount).toBe(4);
    expect(inspected.metadata.textCount).toBe(2);
    expect(inspected.metadata.bounds).toEqual(
      expect.objectContaining({ minX: 0, minY: 0, maxX: 100, maxY: 30, width: 100, height: 30 }),
    );

    const targetIds = inspected.targets.map((t) => t.id);
    expect(targetIds).toEqual(
      expect.arrayContaining(["summary", "layers", "entities", "texts", "blocks", "layer:WALLS", "layer:NOTES"]),
    );

    const summary = await cad2dExtractor.read(ctx, { target: "summary", maxBytes: 8192 });
    expect(summary.content).toContain("AC1032");
    expect(summary.content).toContain("millimeters");

    const layers = await cad2dExtractor.read(ctx, { target: "layers", maxBytes: 8192 });
    expect(layers.content).toContain("WALLS");
    expect(layers.content).toContain("NOTES");
    expect(layers.content).toContain("| no |");

    const entities = await cad2dExtractor.read(ctx, { target: "entities", maxBytes: 8192 });
    expect(entities.content).toContain("INSERT");
    expect(entities.content).toContain("MTEXT");
    expect(entities.content).toContain("line");

    const texts = await cad2dExtractor.read(ctx, { target: "texts", maxBytes: 8192 });
    expect(texts.content).toContain("Main Entry");
    expect(texts.content).toContain("Room 101");

    const blocks = await cad2dExtractor.read(ctx, { target: "blocks", maxBytes: 8192 });
    expect(blocks.content).toContain("DOOR");
    expect(blocks.content).toContain("(1, 2)");

    const notesLayer = await cad2dExtractor.read(ctx, { target: "layer:NOTES", maxBytes: 8192 });
    expect(notesLayer.content).toContain("# Layer: NOTES");
    expect(notesLayer.content).toContain("Main Entry");

    await expect(cad2dExtractor.read(ctx, { target: "layer:MISSING", maxBytes: 8192 })).rejects.toMatchObject({
      code: "target-not-found",
    });
    await expect(cad2dExtractor.read(ctx, { target: "unknown-target", maxBytes: 8192 })).rejects.toBeInstanceOf(
      AgentError,
    );
  });

  it("extracts metadata, layers, blocks, and texts from Binary DXF", async () => {
    const ctx = makeContext(new Uint8Array(readFileSync(SAMPLE_BINARY_DXF)), "sample-binary.dxf");
    const inspected = await cad2dExtractor.inspect(ctx);

    expect(inspected.metadata.format).toBe("dxf");
    expect(inspected.metadata.encoding).toBe("binary");
    expect(inspected.metadata.acadVersion).toBe("AC1027");
    expect(inspected.metadata.units).toBe("millimeters");
    expect(inspected.metadata.textCount).toBe(1);

    const summary = await cad2dExtractor.read(ctx, { target: "summary", maxBytes: 8192 });
    expect(summary.content).toContain("Binary DXF");
    expect(summary.content).toContain("AC1027");

    const texts = await cad2dExtractor.read(ctx, { target: "texts", maxBytes: 8192 });
    expect(texts.content).toContain("Binary DXF Sample");

    const blocks = await cad2dExtractor.read(ctx, { target: "blocks", maxBytes: 8192 });
    expect(blocks.content).toContain("MARKER");
  });

  it("rejects truncated binary DXF files with invalid-file", async () => {
    const binaryHeader = new Uint8Array([
      ...new TextEncoder().encode("AutoCAD Binary DXF\r\n"),
      0x1a,
      0x00,
      0x00,
    ]);
    const ctx = makeContext(binaryHeader, "binary.dxf");
    await expect(cad2dExtractor.inspect(ctx)).rejects.toMatchObject({
      name: "AgentError",
      code: "invalid-file",
    });
  });
});

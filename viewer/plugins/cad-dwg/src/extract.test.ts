// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";
import { AgentError, isViewerAbortError, type ExtractContext } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import type { DwgDatabase } from "@mlightcad/libredwg-web";
import cadDwgExtractor, { analyzeDwgDatabase, buildDwgInspectPayload, readDwgAnalysis } from "./extract";

const SAMPLE_DWG = resolve(__dirname, "../examples/sample.dwg");
const dwgFiles: string[] = JSON.parse(process.env.DWG_TEST_FILES || "[]");

function makeContext(bytes: Uint8Array, name = "sample.dwg", signal?: AbortSignal): ExtractContext {
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([bytes.slice()], name),
    vendor: createNodeVendorAssets(),
    signal: signal ?? new AbortController().signal,
  };
}

function createMockDatabase(): DwgDatabase {
  const entities = [
    { type: "LINE", layer: "WALLS", ownerBlockRecordSoftId: "1", startPoint: { x: 0, y: 0 }, endPoint: { x: 50, y: 0 } },
    { type: "LINE", layer: "WALLS", ownerBlockRecordSoftId: "1", startPoint: { x: 50, y: 0 }, endPoint: { x: 50, y: 20 } },
    {
      type: "TEXT",
      layer: "LABELS",
      ownerBlockRecordSoftId: "1",
      text: "Reception %%d22",
      startPoint: { x: 10, y: 5 },
      textHeight: 2.5,
      rotation: 0,
      generationFlag: 0,
    },
    {
      type: "MTEXT",
      layer: "LABELS",
      ownerBlockRecordSoftId: "1",
      text: "{\\fArial;Suite 400\\PNorth Wing}",
      insertionPoint: { x: 25, y: 12 },
      textHeight: 3,
      rotation: 0,
      attachmentPoint: 1,
      rectWidth: 20,
    },
  ];
  return {
    header: { INSUNITS: 4 },
    entities,
    tables: {
      LAYER: {
        entries: [
          { name: "0", colorIndex: 7, off: false, frozen: false },
          { name: "WALLS", colorIndex: 1, off: false, frozen: false },
          { name: "LABELS", colorIndex: 3, off: false, frozen: true },
        ],
      },
      BLOCK_RECORD: {
        entries: [
          { name: "*Model_Space", handle: "1", basePoint: { x: 0, y: 0 }, entities },
          { name: "DOOR_A", handle: "2", basePoint: { x: 2, y: 4 }, entities: [entities[0]] },
        ],
      },
    },
  } as unknown as DwgDatabase;
}

describe("cad-dwg Agent extractor", () => {
  it("loads LibreDWG WASM and rejects the 128-byte examples/sample.dwg header stub with invalid-file", async () => {
    const bytes = new Uint8Array(readFileSync(SAMPLE_DWG));
    expect(bytes.byteLength).toBeGreaterThanOrEqual(128);
    const ctx = makeContext(bytes, "sample.dwg");
    await expect(cadDwgExtractor.inspect(ctx)).rejects.toMatchObject({
      name: "AgentError",
      code: "invalid-file",
    });
  }, 30_000);

  it("rejects non-DWG bytes and respects AbortSignal", async () => {
    const badCtx = makeContext(new TextEncoder().encode("not a dwg file at all"), "bad.dwg");
    await expect(cadDwgExtractor.inspect(badCtx)).rejects.toMatchObject({
      name: "AgentError",
      code: "invalid-file",
    });

    const controller = new AbortController();
    controller.abort();
    const abortedCtx = makeContext(new Uint8Array(256), "aborted.dwg", controller.signal);
    let caught: unknown;
    try {
      await cadDwgExtractor.inspect(abortedCtx);
    } catch (error) {
      caught = error;
    }
    expect(isViewerAbortError(caught)).toBe(true);
  });

  it("analyzes a rich mock DwgDatabase and reads all targets with filtering and pagination", () => {
    const analysis = analyzeDwgDatabase(createMockDatabase(), {
      version: "AC1032",
      sizeBytes: 4096,
      unknownEntityCount: 2,
      parserWarnings: 1,
    });

    const inspected = buildDwgInspectPayload(analysis);
    expect(inspected.metadata).toMatchObject({
      format: "dwg",
      version: "AC1032",
      units: "millimeters",
      sizeBytes: 4096,
      layerCount: 3,
      blockCount: 2,
      entityCount: 4,
      textCount: 2,
      unknownEntityCount: 2,
      parserWarnings: 1,
    });
    expect(inspected.metadata.bounds).toEqual(
      expect.objectContaining({ minX: 0, minY: 0, maxX: 50, maxY: 20, width: 50, height: 20 }),
    );
    expect(inspected.targets.map((t) => t.id)).toEqual(
      expect.arrayContaining(["summary", "layers", "entities", "texts", "blocks", "layer:WALLS", "layer:LABELS"]),
    );

    const summary = readDwgAnalysis(analysis, { target: "summary", maxBytes: 8192 });
    expect(summary.content).toContain("AC1032");
    expect(summary.content).toContain("millimeters");

    const layers = readDwgAnalysis(analysis, { target: "layers", maxBytes: 8192 });
    expect(layers.content).toContain("WALLS");
    expect(layers.content).toContain("LABELS");
    expect(layers.content).toContain("| no |");

    const entities = readDwgAnalysis(analysis, { target: "entities", maxBytes: 8192 });
    expect(entities.content).toContain("LINE");
    expect(entities.content).toContain("MTEXT");

    const texts = readDwgAnalysis(analysis, { target: "texts", maxBytes: 8192 });
    expect(texts.content).toContain("Reception °22");
    expect(texts.content).toContain("Suite 400 North Wing");

    const blocks = readDwgAnalysis(analysis, { target: "blocks", maxBytes: 8192 });
    expect(blocks.content).toContain("DOOR_A");
    expect(blocks.content).toContain("(2, 4)");

    const labelsLayer = readDwgAnalysis(analysis, { target: "layer:LABELS", maxBytes: 8192 });
    expect(labelsLayer.content).toContain("# Layer: LABELS");
    expect(labelsLayer.content).toContain("Reception °22");

    const filtered = readDwgAnalysis(analysis, { target: "texts", filter: "north wing", maxBytes: 8192 });
    expect(filtered.filterApplied).toBe(true);
    expect(filtered.content).toContain("Suite 400 North Wing");
    expect(filtered.content).not.toContain("Reception");

    const page1 = readDwgAnalysis(analysis, { target: "summary", maxBytes: 180 });
    expect(page1.truncated).toBe(true);
    expect(page1.nextCursor).toBeDefined();
    const page2 = readDwgAnalysis(analysis, { target: "summary", cursor: page1.nextCursor, maxBytes: 180 });
    expect(page2.content.length).toBeGreaterThan(0);

    expect(() => readDwgAnalysis(analysis, { target: "layer:NON_EXISTENT", maxBytes: 8192 })).toThrow(AgentError);
    expect(() => readDwgAnalysis(analysis, { target: "bogus", maxBytes: 8192 })).toThrowError(
      expect.objectContaining({ code: "target-not-found" }),
    );
  });

  it("still extracts metadata and texts when convertDrawing fails on geometry-less databases", () => {
    const emptyGeoDb = {
      header: { INSUNITS: 6 },
      entities: [{ type: "TEXT", layer: "NOTES", text: "Title Block\\PRev A", startPoint: { x: 1, y: 2 } }],
      tables: {
        LAYER: { entries: [{ name: "NOTES", colorIndex: 2 }] },
        BLOCK_RECORD: { entries: [] },
      },
    } as unknown as DwgDatabase;

    const analysis = analyzeDwgDatabase(emptyGeoDb, {
      version: "AC1027",
      sizeBytes: 512,
      unknownEntityCount: 0,
      parserWarnings: 0,
    });
    expect(analysis.bounds).toBeUndefined();
    expect(analysis.units).toBe("meters");
    expect(analysis.texts).toHaveLength(1);
    expect(analysis.texts[0].text).toBe("Title Block Rev A");
  });

  it.skipIf(!dwgFiles.length)(
    "passes extractor compliance on real DWG files from DWG_TEST_FILES",
    async () => {
      await assertExtractorCompliance(
        cadDwgExtractor,
        dwgFiles.map((filePath) => ({
          name: filePath.split("/").pop() ?? "drawing.dwg",
          filePath,
          invalidBytes: new TextEncoder().encode("not a dwg"),
          smallMaxBytes: 180,
        })),
      );
    },
    60_000,
  );
});

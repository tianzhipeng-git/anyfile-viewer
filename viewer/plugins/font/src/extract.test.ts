// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_READ_MAX_BYTES, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import extractor from "./extract";

const EXAMPLES = resolve(import.meta.dirname, "../examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function createContext(filePath: string, name: string) {
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("font ./extract compliance", () => {
  it("passes extractor compliance on TTF, OTF, WOFF, and WOFF2 fixtures", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "Abel-Regular.ttf",
        filePath: resolve(EXAMPLES, "Abel-Regular.ttf"),
        invalidBytes: new TextEncoder().encode("not a font file"),
        targetId: "tables",
        filter: "head",
        smallMaxBytes: 180,
      },
      {
        name: "SourceSans3-Regular.otf",
        filePath: resolve(EXAMPLES, "SourceSans3-Regular.otf"),
        targetId: "overview",
        filter: "Source",
        smallMaxBytes: 200,
      },
      {
        name: "Abel-Regular.woff",
        filePath: resolve(EXAMPLES, "Abel-Regular.woff"),
        targetId: "unicode-ranges",
        filter: "Latin",
        smallMaxBytes: 160,
      },
      {
        name: "Abel-Regular.woff2",
        filePath: resolve(EXAMPLES, "Abel-Regular.woff2"),
        targetId: "tables",
        filter: "cmap",
        smallMaxBytes: 160,
      },
    ]);
  });

  it("extracts font metadata, metrics, Unicode ranges, and per-table details", async () => {
    const context = createContext(resolve(EXAMPLES, "Abel-Regular.ttf"), "Abel-Regular.ttf");
    const inspected = await extractor.inspect(context);
    expect(inspected.metadata.family).toBe("Abel");
    expect(inspected.metadata.glyphs).toBeGreaterThan(0);
    expect(inspected.metadata.unitsPerEm).toBeGreaterThan(0);
    expect(inspected.metadata.unicodeRangeCount).toBeGreaterThan(0);
    expect(inspected.targets.some((t) => t.id === "unicode-ranges")).toBe(true);
    expect(inspected.targets.some((t) => t.id === "table:head")).toBe(true);

    const headTable = await extractor.read(context, { target: "table:head", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(headTable.content).toContain("Units Per Em");
  });
});

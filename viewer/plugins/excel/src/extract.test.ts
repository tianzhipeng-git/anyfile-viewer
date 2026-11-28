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

describe("excel ./extract compliance", () => {
  it("passes extractor compliance on demo.xlsx", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "demo.xlsx",
        filePath: resolve(EXAMPLES, "demo.xlsx"),
        invalidBytes: new TextEncoder().encode("not a zip workbook"),
        filter: "a",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("exposes sheets in targets and supports 1-based sheet:<n> indexing", async () => {
    const context = createContext(resolve(EXAMPLES, "demo.xlsx"), "demo.xlsx");
    const inspected = await extractor.inspect(context);
    expect(inspected.metadata.sheetCount).toBeGreaterThan(0);
    expect(inspected.targets.length).toBe(inspected.metadata.sheetCount);
    expect(inspected.targets[0].id).toMatch(/^sheet:/);

    const byIndex = await extractor.read(context, { target: "sheet:1", maxBytes: DEFAULT_READ_MAX_BYTES });
    const byId = await extractor.read(context, { target: inspected.targets[0].id, maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(byIndex.content).toBe(byId.content);
    expect(byIndex.contentType).toBe("markdown");
  });
});

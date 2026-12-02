// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import extractor from "./extract";
import { MAX_SOURCE_MAP_BYTES } from "./parser";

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

describe("dev-source-map ./extract compliance", () => {
  it("passes extractor compliance on sample.js.map", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "sample.js.map",
        filePath: resolve(EXAMPLES, "sample.js.map"),
        invalidBytes: new TextEncoder().encode("{not valid json"),
        targetId: "mappings",
        filter: "index.ts",
        smallMaxBytes: 160,
      },
    ]);
  });

  it("reads embedded sourcesContent via source:<index> target", async () => {
    const context = createContext(resolve(EXAMPLES, "sample.js.map"), "sample.js.map");
    const inspected = await extractor.inspect(context);
    expect(inspected.metadata.version).toBe(3);
    expect(inspected.metadata.sourceCount).toBe(2);
    expect(inspected.metadata.embeddedSourceCount).toBe(2);
    expect(inspected.targets.some((t) => t.id === "source:0")).toBe(true);
    expect(inspected.targets.some((t) => t.id === "source:1")).toBe(true);

    const src0 = await extractor.read(context, { target: "source:0", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(src0.contentType).toBe("text");
    expect(src0.content).toContain("console.log(add(1, 2))");

    const src1 = await extractor.read(context, { target: "source:1", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(src1.content).toContain("export const add");
  });

  it("rejects source maps larger than 128 MiB before reading", async () => {
    const oversized: ExtractContext = {
      source: {
        name: "huge.js.map",
        size: MAX_SOURCE_MAP_BYTES + 1,
        read: async () => { throw new Error("should not read oversized source map"); },
        readSync: () => { throw new Error("should not read oversized source map"); },
      },
      file: { name: "huge.js.map", size: MAX_SOURCE_MAP_BYTES + 1 } as File,
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    await expect(extractor.inspect(oversized)).rejects.toMatchObject({
      code: "resource-limit",
      message: expect.stringContaining("128 MiB"),
    });
    await expect(extractor.read(oversized, { maxBytes: DEFAULT_READ_MAX_BYTES })).rejects.toMatchObject({
      code: "resource-limit",
    });
  });
});

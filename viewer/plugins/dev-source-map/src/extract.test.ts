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
});

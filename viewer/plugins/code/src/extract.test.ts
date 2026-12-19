// @vitest-environment node
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HARD_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function context(name: string, bytes: Uint8Array<ArrayBuffer>): ExtractContext {
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([bytes], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("ace-code-text ./extract", () => {
  it("passes extractor compliance on real examples", async () => {
    await assertExtractorCompliance(extractor, [
      { name: "sample.py", filePath: resolve(EXAMPLES, "sample.py"), filter: "def", smallMaxBytes: 120 },
      { name: "sample.json", filePath: resolve(EXAMPLES, "sample.json"), smallMaxBytes: 80 },
      { name: "Dockerfile", filePath: resolve(EXAMPLES, "Dockerfile"), smallMaxBytes: 80 },
    ]);
  });

  it("extracts XML and plain text with language metadata and rejects binary NUL input", async () => {
    const xmlBytes = new TextEncoder().encode("<invoice><id>42</id></invoice>");
    const inspected = await extractor.inspect(context("invoice.xml", xmlBytes));
    expect(inspected.metadata).toMatchObject({
      encoding: "utf-8",
      language: "xml",
      lineCount: 1,
      sizeBytes: xmlBytes.byteLength,
    });
    expect(inspected.targets).toEqual([
      { id: "content", title: "invoice.xml", kind: "entry", size: 1 },
    ]);

    const read = await extractor.read(context("invoice.xml", xmlBytes), { maxBytes: HARD_READ_MAX_BYTES });
    expect(read.content).toBe("<invoice><id>42</id></invoice>");
    expect(read.contentType).toBe("text");
    expect(read.truncated).toBe(false);

    const binaryBytes = new Uint8Array([0x00, 0x01, 0x02, 0x03]);
    await expect(extractor.inspect(context("bad.txt", binaryBytes))).rejects.toMatchObject({
      code: "invalid-file",
    });

    await expect(
      extractor.read(context("invoice.xml", xmlBytes), { target: "missing", maxBytes: HARD_READ_MAX_BYTES }),
    ).rejects.toMatchObject({ code: "target-not-found" });
  });
});

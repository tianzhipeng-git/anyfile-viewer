// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import { describe, expect, it } from "vitest";
import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");

function contextFor(name: string) {
  const bytes = new Uint8Array(readFileSync(resolve(EXAMPLES, name)));
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([bytes], name),
    vendor: createNodeVendorAssets(),
    signal: new AbortController().signal,
  };
}

describe("publisher ./extract (libmspub WASM in Node)", () => {
  it("passes extractor compliance on real .pub samples", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "fdo59355-1.pub",
        filePath: resolve(EXAMPLES, "fdo59355-1.pub"),
        targetId: "page:1",
        smallMaxBytes: 200,
        invalidBytes: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
      },
      {
        name: "testPUBLISHER.pub",
        filePath: resolve(EXAMPLES, "testPUBLISHER.pub"),
        targetId: "page:1",
      },
    ]);
  }, 30_000);

  it("extracts page dimensions, OLE metadata, structure and text from real .pub fixtures", async () => {
    const tikaContext = contextFor("testPUBLISHER.pub");
    const inspected = await extractor.inspect(tikaContext);
    expect(inspected.metadata).toMatchObject({
      format: "pub",
      pages: 1,
      pageSizes: ["8.27 × 11.69 in"],
      documentProperties: {
        "dc:creator": "Nick Burch",
      },
    });
    expect(inspected.targets.map((target) => target.id)).toEqual(["page:1"]);

    const read = await extractor.read(tikaContext, { maxBytes: 48 * 1024 });
    expect(read.content).toContain("## Page 1");
    expect(read.content).toContain("0123456789abcdef");
    expect(read.content).not.toContain("<path");

    const filtered = await extractor.read(tikaContext, { target: "page:1", filter: "abcdef", maxBytes: 48 * 1024 });
    expect(filtered.filterApplied).toBe(true);
    expect(filtered.content).toContain("0123456789abcdef");

    await expect(extractor.read(tikaContext, { target: "page:2", maxBytes: 1024 })).rejects.toMatchObject({
      code: "target-not-found",
    });

    const fdoContext = contextFor("fdo59355-1.pub");
    const fdoInspected = await extractor.inspect(fdoContext);
    expect(fdoInspected.metadata).toMatchObject({
      format: "pub",
      pages: 2,
      pageSizes: ["8.27 × 11.69 in"],
    });
    expect(fdoInspected.targets.map((target) => target.id)).toEqual(["page:1", "page:2"]);
  }, 30_000);
});

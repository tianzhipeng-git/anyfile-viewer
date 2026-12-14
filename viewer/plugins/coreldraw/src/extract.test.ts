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

describe("coreldraw ./extract (libcdr WASM in Node)", () => {
  it("passes extractor compliance on real .cdr and .cmx samples", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "fdo65220-2.cdr",
        filePath: resolve(EXAMPLES, "fdo65220-2.cdr"),
        targetId: "page:1",
        smallMaxBytes: 120,
        invalidBytes: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x04, 0x00, 0x00, 0x00, 0x43, 0x44, 0x52, 0x44]),
      },
      {
        name: "fdo65220-2-riff.cdr",
        filePath: resolve(EXAMPLES, "fdo65220-2-riff.cdr"),
        targetId: "page:1",
      },
      {
        name: "fdo63782-1.cmx",
        filePath: resolve(EXAMPLES, "fdo63782-1.cmx"),
        targetId: "page:1",
      },
    ]);
  }, 30_000);

  it("extracts page dimensions and drawing statistics from real .cdr and .cmx fixtures", async () => {
    const zipCdr = contextFor("fdo65220-2.cdr");
    const zipInspected = await extractor.inspect(zipCdr);
    expect(zipInspected.metadata).toMatchObject({
      format: "cdr",
      pages: 1,
      pageSizes: ["8.27 × 11.69 in"],
    });
    expect(Number(zipInspected.metadata.drawingElements)).toBeGreaterThan(0);
    expect(zipInspected.targets.map((target) => target.id)).toEqual(["page:1"]);

    const zipRead = await extractor.read(zipCdr, { maxBytes: 48 * 1024 });
    expect(zipRead.content).toContain("## Page 1");
    expect(zipRead.content).toContain("8.27 × 11.69 in");
    expect(zipRead.content).not.toContain("<path");

    await expect(extractor.read(zipCdr, { target: "page:2", maxBytes: 1024 })).rejects.toMatchObject({
      code: "target-not-found",
    });

    const riffCdr = contextFor("fdo65220-2-riff.cdr");
    const riffInspected = await extractor.inspect(riffCdr);
    expect(riffInspected.metadata).toMatchObject({
      format: "cdr",
      pages: 1,
      pageSizes: ["8.27 × 11.69 in"],
    });

    const cmx = contextFor("fdo63782-1.cmx");
    const cmxInspected = await extractor.inspect(cmx);
    expect(cmxInspected.metadata).toMatchObject({
      format: "cmx",
      pages: 1,
      pageSizes: ["2.64 × 2.65 in"],
    });
    expect(Number(cmxInspected.metadata.drawingElements)).toBeGreaterThan(5);
  }, 30_000);
});

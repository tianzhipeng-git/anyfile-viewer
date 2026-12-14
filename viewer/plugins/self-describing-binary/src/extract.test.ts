// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HARD_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };
const bytesOf = (name: string) => new Uint8Array(readFileSync(resolve(EXAMPLES, name)));
const fixture = (name: string, extra: object = {}) => ({ name, filePath: resolve(EXAMPLES, name), ...extra });

function context(name: string, bytes = bytesOf(name)): ExtractContext {
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([bytes], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("self-describing binary ./extract", () => {
  it("passes extractor compliance on the real BSON document", async () => {
    await assertExtractorCompliance(extractor, [
      fixture("sample.bson", { filter: "nested", smallMaxBytes: 120 }),
    ]);
  });

  it("reports format and top-level targets", async () => {
    const inspected = await extractor.inspect(context("sample.bson"));
    expect(inspected.metadata).toMatchObject({ format: "bson", rootKind: "map" });
    const ids = inspected.targets.map(({ id }) => id);
    expect(ids[0]).toBe("root");
    expect(ids).toContain("key:name");
    expect(ids).toContain("key:nested");
  });

  it("renders a filterable JSON listing", async () => {
    const all = await extractor.read(context("sample.cbor"), { maxBytes: HARD_READ_MAX_BYTES });
    expect(all.content).toContain('"name": "anyfile-demo"');
    expect(all.contentType).toBe("json");

    const filtered = await extractor.read(context("sample.cbor"), { filter: "version", maxBytes: HARD_READ_MAX_BYTES });
    expect(filtered.filterApplied).toBe(true);
    expect(filtered.content).toContain("version");
    expect(filtered.content).not.toContain("anyfile-demo");
  });

  it("reads a single key target", async () => {
    const result = await extractor.read(context("sample.msgpack"), { target: "key:name", maxBytes: HARD_READ_MAX_BYTES });
    expect(result.content).toContain("\"anyfile-demo\"");
  });

  it("rejects non-document input with invalid-file", async () => {
    // 0xc1 is a permanently reserved / never-used MessagePack token.
    const bad = new Uint8Array([0xc1, 0x00, 0x00]);
    await expect(extractor.inspect(context("bad.msgpack", bad))).rejects.toMatchObject({ code: "invalid-file" });
  });
});

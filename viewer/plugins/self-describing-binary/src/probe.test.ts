import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { assertReadsWithin, createTrackedFile } from "@anyfile/viewer-test";

import { probeSelfDescribing } from "./probe";

const examples = join(process.cwd(), "examples");
const read = (name: string) => new Uint8Array(readFileSync(join(examples, name)));

function context(name: string) {
  return { file: new File([read(name)], name), signal: new AbortController().signal };
}

describe("self-describing binary probe", () => {
  it("recognizes BSON, CBOR and MessagePack samples", async () => {
    await expect(probeSelfDescribing(context("sample.bson"))).resolves.toBe(4);
    await expect(probeSelfDescribing(context("sample.cbor"))).resolves.toBe(4);
    await expect(probeSelfDescribing(context("sample.msgpack"))).resolves.toBe(4);
  });

  it("rejects files with no recognised extension", async () => {
    const text = new TextEncoder().encode("plain text, not a document");
    await expect(probeSelfDescribing({ file: new File([text], "notes.bin"), signal: new AbortController().signal })).resolves.toBe(0);
    await expect(probeSelfDescribing({ file: new File([], "empty.bson"), signal: new AbortController().signal })).resolves.toBe(0);
  });

  it("rejects a .bson file without a valid document header", async () => {
    const text = new TextEncoder().encode("this is not really bson data at all");
    await expect(probeSelfDescribing({ file: new File([text], "fake.bson"), signal: new AbortController().signal })).resolves.toBe(0);
  });

  it("reads only a bounded header", async () => {
    const { file, reads } = createTrackedFile(read("sample.bson"), "sample.bson");
    await probeSelfDescribing({ file, signal: new AbortController().signal });
    expect(reads.length).toBe(1);
    assertReadsWithin(reads, [{ start: 0, end: 64 * 1024 }]);
  });

  it("propagates cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeSelfDescribing({ file: new File([read("sample.bson")], "sample.bson"), signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});

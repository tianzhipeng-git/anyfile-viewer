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

  it("recognizes valid BSON documents larger than the 64 KiB probe head with a bounded tail read", async () => {
    // Valid BSON document: int32 size + string element ("s" -> 70 KiB of 'a') + trailing 0x00.
    const payloadLength = 70 * 1024;
    const totalSize = 4 + 1 + 2 + 4 + (payloadLength + 1) + 1;
    const doc = new Uint8Array(totalSize);
    const view = new DataView(doc.buffer);
    view.setInt32(0, totalSize, true);
    doc[4] = 0x02; // string
    doc[5] = 0x73; // "s"
    doc[6] = 0x00;
    view.setInt32(7, payloadLength + 1, true);
    doc.fill(0x61, 11, 11 + payloadLength);
    doc[11 + payloadLength] = 0x00;
    doc[totalSize - 1] = 0x00;

    const { file, reads } = createTrackedFile(doc, "large.bson");
    await expect(probeSelfDescribing({ file, signal: new AbortController().signal })).resolves.toBe(4);
    expect(reads.length).toBe(2);
    assertReadsWithin(reads, [
      { start: 0, end: 64 * 1024 },
      { start: totalSize - 1, end: totalSize },
    ]);

    // Corrupt terminator byte on a >64 KiB .bson must be rejected.
    const badTail = doc.slice();
    badTail[totalSize - 1] = 0x01;
    await expect(probeSelfDescribing({ file: new File([badTail], "corrupt-tail.bson"), signal: new AbortController().signal }))
      .resolves.toBe(0);

    // Truncated >64 KiB .bson (declared size > file.size) must be rejected.
    const truncated = doc.slice(0, totalSize - 10);
    await expect(probeSelfDescribing({ file: new File([truncated], "truncated.bson"), signal: new AbortController().signal }))
      .resolves.toBe(0);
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

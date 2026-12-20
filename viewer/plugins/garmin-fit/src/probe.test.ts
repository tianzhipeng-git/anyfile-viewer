import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { assertReadsWithin, createTrackedFile } from "@anyfile/viewer-test";

import { FIT_PROBE_BYTES, probeGarminFit } from "./probe";

const SAMPLE = new Uint8Array(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../examples/running-45min.fit")));

function probe(bytes: Uint8Array, name = "activity.fit") {
  const tracked = createTrackedFile(bytes, name);
  return { tracked, result: probeGarminFit({ file: tracked.file, signal: new AbortController().signal }) };
}

describe("garmin-fit probe", () => {
  it("accepts the real sample after reading only the header", async () => {
    const { tracked, result } = probe(SAMPLE);
    expect(await result).toBe(3);
    assertReadsWithin(tracked.reads, [{ start: 0, end: FIT_PROBE_BYTES }]);
  });

  it("rejects short files, foreign bytes and mismatched data sizes", async () => {
    expect(await probe(SAMPLE.slice(0, 10)).result).toBe(0);
    expect(await probe(new TextEncoder().encode("plain text, definitely not a FIT file")).result).toBe(0);

    const wrongSignature = SAMPLE.slice(0, 64);
    wrongSignature.set(new TextEncoder().encode(".BAD"), 8);
    expect(await probe(wrongSignature).result).toBe(0);

    const oversizedSection = SAMPLE.slice(0, 64);
    new DataView(oversizedSection.buffer).setUint32(4, 0xffffffff, true);
    expect(await probe(oversizedSection).result).toBe(0);

    const wrongHeaderSize = SAMPLE.slice(0, 64);
    wrongHeaderSize[0] = 10;
    expect(await probe(wrongHeaderSize).result).toBe(0);
  });

  it("accepts a zero data size when records follow the header", async () => {
    const zeroSize = SAMPLE.slice(0, 1024);
    new DataView(zeroSize.buffer).setUint32(4, 0, true);
    expect(await probe(zeroSize).result).toBe(3);
  });

  it("throws AbortError when probing an aborted context", async () => {
    const aborted = new AbortController();
    aborted.abort();
    await expect(probeGarminFit({ file: new File([SAMPLE.slice().buffer as ArrayBuffer], "a.fit"), signal: aborted.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});

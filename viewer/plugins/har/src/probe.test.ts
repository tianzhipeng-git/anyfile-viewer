import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { assertProbeBoundedReads, assertReadsWithin, createTrackedFile } from "@anyfile/viewer-test";

import { MAX_HAR_BYTES } from "./parse";
import { HAR_PROBE_BYTES, probeHar } from "./probe";

const examples = join(process.cwd(), "examples");
const sample = new Uint8Array(readFileSync(join(examples, "network.har")));

function context(contents: BlobPart, name = "network.har") {
  return { file: new File([contents], name), signal: new AbortController().signal };
}

describe("HAR probe", () => {
  it("recognizes a real HAR sample", async () => {
    await expect(probeHar(context(sample.slice().buffer as ArrayBuffer))).resolves.toBe(3);
  });

  it("rejects JSON that is not a HAR document", async () => {
    await expect(probeHar(context('{"log": {"version": "1.2"}}'))).resolves.toBe(0);
    await expect(probeHar(context('{"entries": []}'))).resolves.toBe(0);
    await expect(probeHar(context("hello world"))).resolves.toBe(0);
    await expect(probeHar(context("[" + "1,".repeat(10) + "1]"))).resolves.toBe(0);
    await expect(probeHar({ file: new File([Uint8Array.of(0xff, 0xfe, 0x7b)], "fake.har"), signal: new AbortController().signal }))
      .resolves.toBe(0);
  });

  it("finds `entries` in the tail window of a large HAR", async () => {
    const big = JSON.stringify({
      log: {
        version: "1.2",
        pad: "x".repeat(HAR_PROBE_BYTES + 1000),
        entries: [{ request: { method: "GET", url: "https://example.com/" }, response: { status: 200 } }],
      },
    });
    await expect(probeHar(context(big))).resolves.toBe(3);
  });

  it("reads only bounded slices", async () => {
    const { file, reads } = createTrackedFile(sample, "network.har");
    await probeHar({ file, signal: new AbortController().signal });
    assertReadsWithin(reads, [{ start: 0, end: HAR_PROBE_BYTES }]);
  });

  it("reads at most 2 * HAR_PROBE_BYTES on a large file", async () => {
    const seed = new TextEncoder().encode('{"log":{"version":"1.2","creator":{"name":"x","version":"1"}}');
    const result = await assertProbeBoundedReads(probeHar, "large.har", {
      seedBytes: seed,
      virtualSize: 64 * 1024 * 1024,
      maxSliceBytes: HAR_PROBE_BYTES,
      maxTotalBytesRead: 2 * HAR_PROBE_BYTES,
    });
    expect(result.supportLevel).toBe(0);
  });

  it("rejects files above the HAR size limit without reading", async () => {
    const slice = vi.fn();
    const oversized = { name: "huge.har", size: MAX_HAR_BYTES + 1, slice } as unknown as File;
    await expect(probeHar({ file: oversized, signal: new AbortController().signal })).resolves.toBe(0);
    expect(slice).not.toHaveBeenCalled();
  });

  it("propagates cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeHar({ file: new File([sample.slice().buffer as ArrayBuffer], "network.har"), signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});

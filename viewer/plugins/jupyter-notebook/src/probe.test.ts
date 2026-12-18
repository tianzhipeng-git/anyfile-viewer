import { describe, expect, it } from "vitest";
import { assertProbeBoundedReads } from "@anyfile/viewer-test";

import { probeNotebook } from "./probe";

function context(content: string, signal = new AbortController().signal) {
  return { file: new File([content], "demo.ipynb"), signal };
}

const MINIMAL = '{"nbformat":4,"nbformat_minor":5,"cells":[]}';

describe("jupyter notebook probe", () => {
  it("recognizes a minimal + a realistic notebook JSON", async () => {
    await expect(probeNotebook(context(MINIMAL))).resolves.toBe(3);
    await expect(probeNotebook(context(JSON.stringify({
      nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [{ cell_type: "code", source: "1+1", outputs: [] }],
    })))).resolves.toBe(3);
  });

  it("rejects unrelated JSON, partial evidence and invalid UTF-8", async () => {
    await expect(probeNotebook(context('{"hello":"world"}'))).resolves.toBe(0);
    await expect(probeNotebook(context('{"nbformat":4}'))).resolves.toBe(0);
    await expect(probeNotebook(context('{"cells":[]}'))).resolves.toBe(0);
    await expect(probeNotebook({ file: new File([Uint8Array.of(0xff, 0xfe)], "fake.ipynb"), signal: new AbortController().signal }))
      .resolves.toBe(0);
  });

  it("recognizes notebooks where cells sits in the tail window", async () => {
    const content = JSON.stringify({
      metadata: { blob: "x".repeat(256 * 1024) },
      nbformat: 4, nbformat_minor: 5,
      cells: [{ cell_type: "markdown", source: "hello", metadata: {} }],
    });
    await expect(probeNotebook(context(content))).resolves.toBe(3);
  });

  it("propagates cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeNotebook(context(MINIMAL, controller.signal))).rejects.toMatchObject({ name: "AbortError" });
  });

  it("reads only bounded head/tail slices", async () => {
    const seedBytes = new TextEncoder().encode('{"nbformat":4,"nbformat_minor":5,"cells":[');
    const result = await assertProbeBoundedReads(probeNotebook, "large.ipynb", {
      seedBytes,
      virtualSize: 32 * 1024 * 1024,
    });
    expect(result.stats.maxSingleReadBytes).toBeLessThanOrEqual(128 * 1024);
    expect(result.stats.totalBytesRead).toBeLessThanOrEqual(256 * 1024);
  });
});

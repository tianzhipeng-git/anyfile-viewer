import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assertProbeBoundedReads } from "@anyfile/viewer-test";

import { probePickleInspector } from "./probe";

function sample(name: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(readFileSync(join(process.cwd(), "examples", name)));
}

function context(bytes: Uint8Array<ArrayBuffer> | string, name = "sample.pkl") {
  return { file: new File([bytes], name), signal: new AbortController().signal };
}

describe("pickle inspector probe", () => {
  it("recognizes real pickle streams across protocols and ZIP checkpoints", async () => {
    await expect(probePickleInspector(context(sample("greeting.pkl")))).resolves.toBe(2);
    await expect(probePickleInspector(context(sample("protocol0.pkl")))).resolves.toBe(2);
    await expect(probePickleInspector(context(sample("protocol5.pkl")))).resolves.toBe(2);
    await expect(probePickleInspector(context(sample("suspicious.pkl")))).resolves.toBe(2);
    await expect(probePickleInspector(context(sample("tensors.pt"), "tensors.pt"))).resolves.toBe(2);
  });

  it("rejects plain text, unrelated ZIP archives and too-short files", async () => {
    await expect(probePickleInspector(context("this is just a plain text note."))).resolves.toBe(0);
    await expect(probePickleInspector(context(Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0x00)))).resolves.toBe(0);
    await expect(probePickleInspector(context(Uint8Array.of(0x80)))).resolves.toBe(0);
    await expect(probePickleInspector(context(new Uint8Array(0)))).resolves.toBe(0);
  });

  it("propagates cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probePickleInspector({ file: new File([sample("greeting.pkl")], "greeting.pkl"), signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
  });

  it("reads only bounded head slices", async () => {
    const result = await assertProbeBoundedReads(probePickleInspector, "large.pkl", {
      seedBytes: sample("greeting.pkl"),
      virtualSize: 32 * 1024 * 1024,
    });
    expect(result.supportLevel).toBe(2);
    expect(result.stats.maxSingleReadBytes).toBeLessThanOrEqual(64 * 1024);
  });
});

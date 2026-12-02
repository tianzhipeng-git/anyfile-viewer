import { describe, expect, it } from "vitest";
import { assertProbeBoundedReads } from "@anyfile/viewer-test";

import { probeDevSourceMap } from "./probe";

function context(content: string, signal = new AbortController().signal) {
  return { file: new File([content], "bundle.js.map"), signal };
}

describe("dev source map probe", () => {
  it("recognizes ordinary and indexed version 3 maps", async () => {
    await expect(probeDevSourceMap(context('{"version":3,"sources":[],"names":[],"mappings":""}'))).resolves.toBe(3);
    await expect(probeDevSourceMap(context('{"version":3,"sections":[]}'))).resolves.toBe(3);
  });

  it("recognizes mappings after a large sourcesContent field", async () => {
    const content = JSON.stringify({
      version: 3,
      sources: ["large.ts"],
      sourcesContent: ["x".repeat(128 * 1024)],
      names: [],
      mappings: "",
    });
    await expect(probeDevSourceMap(context(content))).resolves.toBe(3);
  });

  it("recognizes large maps where mappings sits in the middle outside both 128 KiB windows", async () => {
    const content = JSON.stringify({
      version: 3,
      file: "bundle.js",
      sources: ["src/app.ts"],
      sourcesContent: ["x".repeat(160 * 1024)],
      names: ["render"],
      mappings: "AAAA;".repeat(40 * 1024),
    });
    await expect(probeDevSourceMap(context(content))).resolves.toBe(3);
  });

  it("rejects disguised JSON and invalid UTF-8", async () => {
    await expect(probeDevSourceMap(context('{"hello":"world"}'))).resolves.toBe(0);
    await expect(probeDevSourceMap(context('{"version":3,"sources":["a.ts"]}'))).resolves.toBe(0);
    await expect(probeDevSourceMap(context(JSON.stringify({
      sources: ["a.ts"],
      payload: "x".repeat(300 * 1024),
    })))).resolves.toBe(0);
    await expect(probeDevSourceMap({ file: new File([Uint8Array.of(0xff, 0xfe)], "fake.map"), signal: new AbortController().signal })).resolves.toBe(0);
  });

  it("propagates cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeDevSourceMap(context('{"version":3,"mappings":""}', controller.signal)))
      .rejects.toMatchObject({ name: "AbortError" });
  });

  it("reads at most 256 KiB on large files within and beyond the size limit", async () => {
    const seedBytes = new TextEncoder().encode('{"version":3,"sources":["large.ts"],"sourcesContent":["');
    const withinLimit = await assertProbeBoundedReads(probeDevSourceMap, "large.js.map", {
      seedBytes,
      virtualSize: 64 * 1024 * 1024,
      maxSliceBytes: 256 * 1024,
      maxTotalBytesRead: 256 * 1024,
    });
    expect(withinLimit.supportLevel).toBe(0);
    expect(withinLimit.stats.totalBytesRead).toBeLessThanOrEqual(256 * 1024);

    const oversized = await assertProbeBoundedReads(probeDevSourceMap, "huge.js.map", {
      seedBytes,
      maxSliceBytes: 256 * 1024,
      maxTotalBytesRead: 256 * 1024,
    });
    expect(oversized.supportLevel).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import { assertProbeBoundedReads } from "@anyfile/viewer-test";

import { probeEpub } from "./probe";

describe("epub probe", () => {
  it("reads only bounded slices on oversized ZIP-like files", async () => {
    const { supportLevel, stats } = await assertProbeBoundedReads(probeEpub, "oversized.epub", {
      seedBytes: Uint8Array.of(0x50, 0x4b, 0x03, 0x04),
    });
    expect(supportLevel).toBe(0);
    expect(stats.maxSingleReadBytes).toBeLessThanOrEqual(1024 * 1024);
  });

  it("propagates cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeEpub({ file: new File(["x"], "book.epub"), signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});

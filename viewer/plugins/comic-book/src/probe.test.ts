import { describe, expect, it } from "vitest";
import { assertProbeBoundedReads } from "@anyfile/viewer-test";

import { probeComicBook } from "./probe";

describe("comic book probe", () => {
  it("reads only bounded slices on oversized comic archives", async () => {
    const cbz = await assertProbeBoundedReads(probeComicBook, "oversized.cbz", {
      seedBytes: Uint8Array.of(0x50, 0x4b, 0x03, 0x04),
    });
    expect(cbz.supportLevel).toBe(0);
    expect(cbz.stats.maxSingleReadBytes).toBeLessThanOrEqual(1024 * 1024);

    const cbr = await assertProbeBoundedReads(probeComicBook, "oversized.cbr");
    expect(cbr.supportLevel).toBe(0);

    const cbt = await assertProbeBoundedReads(probeComicBook, "oversized.cbt");
    expect(cbt.supportLevel).toBe(0);
  });

  it("propagates cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeComicBook({ file: new File(["x"], "issue.cbz"), signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});

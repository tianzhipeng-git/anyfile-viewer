import { describe, expect, it } from "vitest";
import { assertProbeBoundedReads } from "@anyfile/viewer-test";

import { probeFictionBook } from "./probe";

describe("fictionbook probe", () => {
  it("reads only bounded slices on oversized FB2 and FB2.ZIP files", async () => {
    const zipped = await assertProbeBoundedReads(probeFictionBook, "oversized.fb2.zip", {
      seedBytes: Uint8Array.of(0x50, 0x4b, 0x03, 0x04),
    });
    expect(zipped.supportLevel).toBe(0);
    expect(zipped.stats.maxSingleReadBytes).toBeLessThanOrEqual(1024 * 1024);

    const xml = await assertProbeBoundedReads(probeFictionBook, "oversized.fb2", {
      maxSliceBytes: 8 * 1024,
      maxTotalBytesRead: 8 * 1024,
    });
    expect(xml.supportLevel).toBe(0);
  });

  it("propagates cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeFictionBook({ file: new File(["x"], "book.fb2.zip"), signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});

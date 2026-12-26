import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assertReadsWithin, createTrackedFile } from "@anyfile/viewer-test";

import { FITS_BLOCK_BYTES, probeFits } from "./probe";

const examplesDir = join(import.meta.dirname, "..", "examples");

describe("fits probe", () => {
  it("returns level 3 for a real FITS image using a bounded header read", async () => {
    const bytes = new Uint8Array(readFileSync(join(examplesDir, "orion-nebula.fits")));
    const { file, reads } = createTrackedFile(bytes, "orion-nebula.fits");
    const level = await probeFits({ file, signal: new AbortController().signal });
    expect(level).toBe(3);
    assertReadsWithin(reads, [{ start: 0, end: FITS_BLOCK_BYTES }]);
  });

  it("accepts a BINTABLE-only FITS file too", async () => {
    const bytes = new Uint8Array(readFileSync(join(examplesDir, "star-catalog.fits")));
    expect(await probeFits({ file: new File([bytes], "star-catalog.fits"), signal: new AbortController().signal })).toBe(3);
  });

  it("rejects disguised, truncated, and non-FITS inputs", async () => {
    for (const negative of ["disguised-text.fits", "truncated-header.fits"]) {
      const bytes = readFileSync(join(examplesDir, negative));
      expect(await probeFits({ file: new File([bytes], negative), signal: new AbortController().signal })).toBe(0);
    }

    // A block that starts with SIMPLE but never reaches an END card before the probe window ends.
    const noEnd = new Uint8Array(FITS_BLOCK_BYTES).fill(0x20);
    noEnd.set(new TextEncoder().encode("SIMPLE  =                    T"), 0);
    expect(await probeFits({ file: new File([noEnd], "no-end.fits"), signal: new AbortController().signal })).toBe(0);

    // SIMPLE with a logical F is not valid.
    const notTrue = new Uint8Array(noEnd);
    notTrue[30] = "F".charCodeAt(0);
    expect(await probeFits({ file: new File([notTrue], "false-simple.fits"), signal: new AbortController().signal })).toBe(0);
  });

  it("propagates abort before reading", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      probeFits({ file: new File(["x".repeat(FITS_BLOCK_BYTES)], "aborted.fits"), signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

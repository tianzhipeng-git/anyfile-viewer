import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assertReadsWithin, createTrackedFile } from "@anyfile/viewer-test";

import { probeMinidump, MINIDUMP_HEADER_BYTES } from "./probe";

const examplesDir = join(import.meta.dirname, "..", "examples");

describe("minidump probe", () => {
  it("returns level 3 for a real crash dump using a bounded header read", async () => {
    const bytes = new Uint8Array(readFileSync(join(examplesDir, "windows-x86-crash.dmp")));
    const { file, reads } = createTrackedFile(bytes, "windows-x86-crash.dmp");
    const level = await probeMinidump({ file, signal: new AbortController().signal });
    expect(level).toBe(3);
    assertReadsWithin(reads, [{ start: 0, end: MINIDUMP_HEADER_BYTES }]);
  });

  it("rejects disguised, truncated, and non-minidump inputs", async () => {
    for (const negative of ["disguised-text.dmp", "truncated-header.dmp"]) {
      const bytes = readFileSync(join(examplesDir, negative));
      expect(await probeMinidump({
        file: new File([bytes], negative),
        signal: new AbortController().signal,
      })).toBe(0);
    }

    // A Windows kernel dump starts with "PAGEDUMP" and is not a user-mode minidump.
    const kernelDump = new Uint8Array(64);
    kernelDump.set(new TextEncoder().encode("PAGEDUMP"), 0);
    expect(await probeMinidump({
      file: new File([kernelDump], "memory.dmp"),
      signal: new AbortController().signal,
    })).toBe(0);

    // Stream directory outside the file.
    const outOfBounds = new Uint8Array(64);
    outOfBounds.set(new TextEncoder().encode("MDMP"), 0);
    const view = new DataView(outOfBounds.buffer);
    view.setUint32(8, 4, true);
    view.setUint32(12, 4096, true);
    expect(await probeMinidump({
      file: new File([outOfBounds], "broken.dmp"),
      signal: new AbortController().signal,
    })).toBe(0);
  });

  it("propagates abort before reading", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      probeMinidump({ file: new File(["\x4d\x44\x4d\x50"], "aborted.dmp"), signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

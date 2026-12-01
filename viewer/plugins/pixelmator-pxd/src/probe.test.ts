import { describe, expect, it } from "vitest";
import { assertProbeBoundedReads } from "@anyfile/viewer-test";
import { zipSync } from "fflate";

import { probePixelmatorPxd } from "./probe";

function pxdFile(entries: Record<string, Uint8Array>, name = "document.pxd") {
  const bytes = zipSync(entries, { level: 0 });
  return new File([bytes.buffer as ArrayBuffer], name);
}

describe("Pixelmator PXD probe", () => {
  it("recognizes a PXD package with metadata and a Quick Look preview", async () => {
    const file = pxdFile({
      "metadata.info": new TextEncoder().encode("SQLite format 3\0metadata"),
      "QuickLook/Thumbnail.webp": new Uint8Array([0x52, 0x49, 0x46, 0x46]),
    });

    await expect(probePixelmatorPxd({ file, signal: new AbortController().signal })).resolves.toBe(2);
  });

  it("rejects an ordinary ZIP renamed to PXD", async () => {
    const file = pxdFile({ "readme.txt": new TextEncoder().encode("not a Pixelmator document") });

    await expect(probePixelmatorPxd({ file, signal: new AbortController().signal })).resolves.toBe(0);
  });

  it("rejects a package without an embedded preview", async () => {
    const file = pxdFile({ "metadata.info": new TextEncoder().encode("SQLite format 3\0metadata") });

    await expect(probePixelmatorPxd({ file, signal: new AbortController().signal })).resolves.toBe(0);
  });

  it("rejects central directories larger than 1 MiB and keeps probe reads bounded", async () => {
    const size = 2 * 1024 * 1024;
    const payload = new Uint8Array(size);
    const eocd = new DataView(payload.buffer, size - 22, 22);
    eocd.setUint32(0, 0x06054b50, true);
    eocd.setUint16(8, 1, true);
    eocd.setUint16(10, 1, true);
    eocd.setUint32(12, 1024 * 1024 + 1, true);
    eocd.setUint32(16, 30, true);
    await expect(probePixelmatorPxd({ file: new File([payload], "huge.pxd"), signal: new AbortController().signal }))
      .resolves.toBe(0);

    const { supportLevel, stats } = await assertProbeBoundedReads(probePixelmatorPxd, "oversized.pxd");
    expect(supportLevel).toBe(0);
    expect(stats.maxSingleReadBytes).toBeLessThanOrEqual(1024 * 1024);
  });
});

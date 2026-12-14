import { describe, expect, it } from "vitest";
import { assertProbeBoundedReads } from "@anyfile/viewer-test";

import { probeCode } from "./probe";

function context(content: BlobPart, name = "source.ts", signal = new AbortController().signal) {
  return { file: new File([content], name), signal };
}

describe("code probe", () => {
  it("returns main-content support for UTF-8 source and empty text files", async () => {
    await expect(probeCode(context("export const answer = 42;\n"))).resolves.toBe(3);
    await expect(probeCode(context("", "empty.txt"))).resolves.toBe(3);
  });

  it("accepts non-UTF-8 legacy encodings and UTF-16 text", async () => {
    // GBK: "# 中文测试\nprint('ok')\n"
    const gbk = Uint8Array.of(
      0x23, 0x20, 0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4, 0x0a,
      0x70, 0x72, 0x69, 0x6e, 0x74, 0x28, 0x27, 0x6f, 0x6b, 0x27, 0x29, 0x0a,
    );
    await expect(probeCode(context(gbk, "gbk-test.py"))).resolves.toBe(3);

    // Shift_JIS: "# 日本語\n"
    const shiftJis = Uint8Array.of(0x23, 0x20, 0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x0a);
    await expect(probeCode(context(shiftJis, "notes.txt"))).resolves.toBe(3);

    // Windows-1252: "café naïve © 2026\n" (0xe9 = é, 0xef = ï, 0xa9 = ©)
    const win1252 = Uint8Array.of(
      0x63, 0x61, 0x66, 0xe9, 0x20, 0x6e, 0x61, 0xef, 0x76, 0x65, 0x20, 0xa9, 0x20, 0x32, 0x30, 0x32, 0x36, 0x0a,
    );
    await expect(probeCode(context(win1252, "latin.txt"))).resolves.toBe(3);

    // UTF-16LE with BOM: "hi\n"
    const utf16le = Uint8Array.of(0xff, 0xfe, 0x68, 0x00, 0x69, 0x00, 0x0a, 0x00);
    await expect(probeCode(context(utf16le, "utf16le.txt"))).resolves.toBe(3);

    // UTF-16BE with BOM: "中文" (U+4E2D U+6587)
    const utf16be = Uint8Array.of(0xfe, 0xff, 0x4e, 0x2d, 0x65, 0x87);
    await expect(probeCode(context(utf16be, "utf16be.txt"))).resolves.toBe(3);

    // UTF-16LE without BOM: "ok\n"
    const utf16leNoBom = Uint8Array.of(0x6f, 0x00, 0x6b, 0x00, 0x0a, 0x00);
    await expect(probeCode(context(utf16leNoBom, "nobom.txt"))).resolves.toBe(3);
  });

  it("rejects genuine binary content and truncated UTF-16 BOMs", async () => {
    // MPEG-TS packet header
    await expect(probeCode(context(Uint8Array.of(0x47, 0x00, 0x10, 0x00), "clip.ts")))
      .resolves.toBe(0);
    // Truncated UTF-16LE BOM (odd byte count)
    await expect(probeCode(context(Uint8Array.of(0xff, 0xfe, 0xfd), "binary.txt")))
      .resolves.toBe(0);
    // UTF-32LE BOM / NUL-padded binary
    await expect(probeCode(context(Uint8Array.of(0xff, 0xfe, 0x00, 0x00, 0x41, 0x00, 0x00, 0x00), "utf32.txt")))
      .resolves.toBe(0);
    // ELF header
    await expect(probeCode(context(Uint8Array.of(0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00, 0x00, 0x00), "a.out")))
      .resolves.toBe(0);
    // PNG header
    await expect(probeCode(context(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), "image.png")))
      .resolves.toBe(0);
    // ZIP header
    await expect(probeCode(context(Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00), "archive.zip")))
      .resolves.toBe(0);
  });

  it("rejects content dominated by control characters", async () => {
    await expect(probeCode(context(Uint8Array.from({ length: 100 }, (_, index) => index % 10 === 0 ? 1 : 65))))
      .resolves.toBe(0);
  });

  it("propagates cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeCode(context("const value = 1;", "source.ts", controller.signal)))
      .rejects.toMatchObject({ name: "AbortError" });
  });

  it("reads only a bounded header slice on oversized files", async () => {
    const { stats } = await assertProbeBoundedReads(probeCode, "large.ts", {
      seedBytes: new TextEncoder().encode("export const answer = 42;\n"),
      maxSliceBytes: 64 * 1024,
      maxTotalBytesRead: 64 * 1024,
    });
    expect(stats.maxSingleReadBytes).toBeLessThanOrEqual(64 * 1024);
  });
});

import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";

import {
  isZipFileEntry,
  openZipReader,
  readZipEntryBlob,
  readZipEntryBytes,
  readZipEntryText,
} from "./bounded";
import { entryBasename, normalizeZipEntryPath, resolveZipEntryMatch } from "./entry-path";
import { blobToBinarySource, findEocdOffset, hasZipEndRecord } from "./eocd";

const signal = () => new AbortController().signal;

describe("@anyfile/viewer-zip shared helpers", () => {
  it("locates EOCD records and rejects non-ZIP blobs without full scan", async () => {
    const zipBytes = zipSync({ "hello.txt": strToU8("hello") });
    expect(findEocdOffset(zipBytes)).toBeGreaterThanOrEqual(0);
    expect(await hasZipEndRecord(new Blob([new Uint8Array(zipBytes)]), signal())).toBe(true);

    const garbage = new Uint8Array(1024).fill(0x41);
    expect(findEocdOffset(garbage)).toBe(-1);
    expect(await hasZipEndRecord(new Blob([garbage]), signal())).toBe(false);
  });

  it("adapts a Blob into a bounded BinarySource", async () => {
    const file = new File([new Uint8Array([10, 20, 30, 40, 50])], "sample.bin");
    const source = blobToBinarySource(file);
    expect(source.name).toBe("sample.bin");
    expect(source.size).toBe(5);
    expect([...await source.read(1, 3, signal())]).toEqual([20, 30, 40]);
    expect((await source.read(10, 5, signal())).byteLength).toBe(0);

    const abort = new AbortController();
    abort.abort();
    await expect(source.read(0, 2, abort.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("opens a ZipReader with EOCD guard and enforces bounded reads", async () => {
    await expect(openZipReader(new Blob([new Uint8Array(64)]), signal())).rejects.toMatchObject({
      code: "invalid-file",
    });

    const utf16Xml = new Uint8Array([0xff, 0xfe, 0x3c, 0x00, 0x61, 0x00, 0x2f, 0x00, 0x3e, 0x00]);
    const zipBytes = zipSync({
      "a.txt": strToU8("hello world"),
      "utf16.xml": utf16Xml,
    });
    const reader = await openZipReader(new Blob([new Uint8Array(zipBytes)]), signal());
    try {
      const entries = (await reader.getEntries()).filter(isZipFileEntry);
      const a = entries.find((e) => e.filename === "a.txt")!;
      const u16 = entries.find((e) => e.filename === "utf16.xml")!;

      expect(new TextDecoder().decode(await readZipEntryBytes(a, 64, signal()))).toBe("hello world");
      expect(await (await readZipEntryBlob(a, 64, signal(), "text/plain")).text()).toBe("hello world");
      expect(await readZipEntryText(u16, 64, signal(), { detectUtf16: true })).toBe("<a/>");

      class CustomLimitError extends Error {}
      await expect(
        readZipEntryBytes(a, 4, signal(), { onLimitExceeded: () => new CustomLimitError("too big") }),
      ).rejects.toBeInstanceOf(CustomLimitError);
    } finally {
      await reader.close();
    }
  });

  it("normalizes and resolves embedded ZIP entry paths with prefix and unique basename fallback", () => {
    expect(normalizeZipEntryPath("/word\\media/../media/./img.png")).toBe("word/media/img.png");
    expect(entryBasename("word/media/img.png")).toBe("img.png");

    const entries = [
      { path: "word/media/image1.png" },
      { path: "word/embeddings/oleObject1.bin" },
      { path: "a/dup.bin" },
      { path: "b/dup.bin" },
    ];
    expect(resolveZipEntryMatch(entries, "entry:word/media/image1.png", { prefix: "entry:" })?.path)
      .toBe("word/media/image1.png");
    expect(resolveZipEntryMatch(entries, "word/embeddings/OLEOBJECT1.BIN", { prefix: "entry:" })?.path)
      .toBe("word/embeddings/oleObject1.bin");
    expect(resolveZipEntryMatch(entries, "oleObject1.bin", { prefix: "entry:" })?.path)
      .toBe("word/embeddings/oleObject1.bin");
    // Ambiguous basename returns undefined
    expect(resolveZipEntryMatch(entries, "dup.bin", { prefix: "entry:" })).toBeUndefined();
    expect(resolveZipEntryMatch(entries, "missing.png", { prefix: "entry:" })).toBeUndefined();
  });
});

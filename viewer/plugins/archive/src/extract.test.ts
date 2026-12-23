// @vitest-environment node
import { resolve } from "node:path";
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";
import { DEFAULT_READ_MAX_BYTES, type ExtractContext } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import { readFileSync } from "node:fs";

import extractor from "./extract";
import { encryptedHeadersRar5Fixture, rar5Fixture, storedRar4Fixture } from "./rar-test-fixtures";
import { encryptedEntryZipFixture } from "./test-fixtures";

const EXAMPLES = resolve(process.cwd(), "examples");
const VENDOR = createNodeVendorAssets();
const NOT_ARCHIVE = new TextEncoder().encode("not an archive at all");

function context(name: string, bytes: Uint8Array = new Uint8Array(readFileSync(resolve(EXAMPLES, name)))): ExtractContext {
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([new Uint8Array(bytes)], name),
    vendor: VENDOR,
    signal: new AbortController().signal,
  };
}

const read = (name: string, target?: string, bytes?: Uint8Array) =>
  extractor.read(context(name, bytes), { target, maxBytes: DEFAULT_READ_MAX_BYTES });

describe("archive ./extract", () => {
  it("passes extractor compliance on ZIP, JMOD, TAR, gzip TAR, RAR and wrapper samples", async () => {
    await assertExtractorCompliance(extractor, [
      { name: "archive.zip", filePath: resolve(EXAMPLES, "archive.zip"), invalidBytes: NOT_ARCHIVE, filter: "txt", smallMaxBytes: 160 },
      { name: "archive.tar", filePath: resolve(EXAMPLES, "archive.tar"), invalidBytes: NOT_ARCHIVE, filter: "payload" },
      { name: "package.tgz", filePath: resolve(EXAMPLES, "package.tgz"), targetId: "entry:payload/资料/说明.txt", smallMaxBytes: 32 },
      { name: "archive.tar.bz2", filePath: resolve(EXAMPLES, "archive.tar.bz2"), targetId: "entry:payload/资料/说明.txt", smallMaxBytes: 32 },
      { name: "archive.tar.xz", filePath: resolve(EXAMPLES, "archive.tar.xz"), targetId: "entry:payload/资料/说明.txt", smallMaxBytes: 32 },
      { name: "archive.tar.zst", filePath: resolve(EXAMPLES, "archive.tar.zst"), targetId: "entry:payload/资料/说明.txt", smallMaxBytes: 32 },
      { name: "module.jmod", filePath: resolve(EXAMPLES, "module.jmod"), unsupportedFilterTargetId: "entry:README.txt" },
      { name: "archive.rar", filePath: resolve(EXAMPLES, "archive.rar"), invalidBytes: NOT_ARCHIVE },
      { name: "archive.7z", filePath: resolve(EXAMPLES, "archive.7z"), invalidBytes: NOT_ARCHIVE, filter: "readme", unsupportedFilterTargetId: "entry:docs/readme.txt" },
      { name: "sample.xz", filePath: resolve(EXAMPLES, "sample.xz"), filter: "crc" },
      { name: "empty-zip64.zip", filePath: resolve(EXAMPLES, "empty-zip64.zip") },
    ]);
  }, 30_000);

  it("summarizes entries and lists readable members as targets", async () => {
    const zip = await extractor.inspect(context("archive.zip"));
    expect(zip.metadata).toMatchObject({ format: "ZIP", entryCount: 3, fileCount: 3, unsafePaths: 1, compression: ["Stored", "Deflate"] });
    expect(zip.targets.map(({ id }) => id)).toContain("entry:资料/说明.txt");

    const rar = await extractor.inspect(context("archive.rar"));
    expect(rar.metadata).toMatchObject({ format: "RAR 5.x", entryCount: 2 });
    expect(rar.targets.map(({ id }) => id)).toEqual([
      "entries",
      "fields",
      "entry:资料/说明.txt",
      "entry:../dangerous-path.txt",
    ]);

    const listing = await read("archive.tar");
    expect(listing.content).toContain("| payload/说明-link | symlink | 0 |");
    expect(listing.content).toContain("-> 资料/说明.txt");
  });

  it("reads text members from ZIP (deflate), JMOD and gzip TAR without dumping binary members", async () => {
    expect((await read("archive.zip", "entry:资料/说明.txt")).content).toBe("unicode ZIP payload\n");
    expect((await read("module.jmod", "entry:README.txt")).content).toContain("Anyfile archive metadata viewer example.");
    expect((await read("package.tgz", "entry:payload/资料/说明.txt")).content).toContain("不应读取其 payload");
    expect((await read("archive.tar", "entry:payload/._README.txt")).content).toBe(
      "Binary member `payload/._README.txt` (163 bytes); content is not shown.",
    );
    expect((await read("archive.rar", "entry:资料/说明.txt")).content).toBe("unicode RAR payload\n");
    await expect(read("archive.zip", "entry:missing.txt")).rejects.toMatchObject({ code: "target-not-found" });
  });

  it("caps large members and maps encrypted members", async () => {
    const big = zipSync({ "big.txt": new TextEncoder().encode("x".repeat(3 * 1024 * 1024)) }, { level: 9 });
    const capped = await extractor.read(context("big.zip", big), { target: "entry:big.txt", maxBytes: 256 * 1024 });
    expect(capped.truncated).toBe(true);
    expect(capped.nextCursor).toBe(`offset:${256 * 1024}`);

    const tail = await extractor.read(context("big.zip", big), {
      target: "entry:big.txt",
      cursor: `offset:${1024 * 1024 - 10}`,
      maxBytes: 256,
    });
    expect(tail.content).toContain(`[member truncated: showing the first ${1024 * 1024} of ${3 * 1024 * 1024} bytes]`);

    await expect(read("locked.zip", "entry:../unsafe.txt", encryptedEntryZipFixture())).rejects.toMatchObject({
      code: "encrypted-file",
    });
  });

  it("extracts complete unencrypted members via openEntry and enforces size/encryption/format guards", async () => {
    const opened = await extractor.openEntry!(context("archive.zip"), {
      entry: "entry:资料/说明.txt",
      maxBytes: 1024 * 1024,
    });
    expect(opened.name).toBe("说明.txt");
    expect(new TextDecoder().decode(opened.bytes)).toBe("unicode ZIP payload\n");

    const bare = await extractor.openEntry!(context("archive.tar"), {
      entry: "payload/README.txt",
      maxBytes: 1024 * 1024,
    });
    expect(bare.name).toBe("README.txt");
    expect(bare.bytes.byteLength).toBeGreaterThan(0);

    await expect(
      extractor.openEntry!(context("archive.zip"), { entry: "资料/说明.txt", maxBytes: 4 }),
    ).rejects.toMatchObject({ code: "resource-limit" });

    await expect(
      extractor.openEntry!(context("locked.zip", encryptedEntryZipFixture()), { entry: "../unsafe.txt", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "encrypted-file" });

    await expect(
      extractor.openEntry!(context("sample.xz"), { entry: "anything.txt", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "unsupported-capability" });

    await expect(
      extractor.openEntry!(context("archive.zip"), { entry: "missing.pdf", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "target-not-found" });
  });

  it("extracts RAR4, RAR5, and SFX RAR members via read/openEntry and enforces size/encryption guards", async () => {
    const opened = await extractor.openEntry!(context("archive.rar"), {
      entry: "entry:资料/说明.txt",
      maxBytes: 1024,
    });
    expect(opened.name).toBe("说明.txt");
    expect(new TextDecoder().decode(opened.bytes)).toBe("unicode RAR payload\n");

    const bare = await extractor.openEntry!(context("archive.rar"), {
      entry: "资料/说明.txt",
      maxBytes: 1024,
    });
    expect(bare.name).toBe("说明.txt");
    expect(new TextDecoder().decode(bare.bytes)).toBe("unicode RAR payload\n");

    const rar5Bytes = new Uint8Array(readFileSync(resolve(EXAMPLES, "archive.rar")));
    const sfxPrefix = new Uint8Array(128).fill(0x90);
    const sfxRar = new Uint8Array(sfxPrefix.length + rar5Bytes.length);
    sfxRar.set(sfxPrefix, 0);
    sfxRar.set(rar5Bytes, sfxPrefix.length);
    const fromSfx = await extractor.openEntry!(context("sfx.rar", sfxRar), {
      entry: "资料/说明.txt",
      maxBytes: 1024,
    });
    expect(new TextDecoder().decode(fromSfx.bytes)).toBe("unicode RAR payload\n");

    const rar4 = storedRar4Fixture("folder/legacy.txt", "stored RAR4 payload\n");
    expect((await read("legacy.rar", "entry:folder/legacy.txt", rar4)).content).toBe("stored RAR4 payload\n");
    const fromRar4 = await extractor.openEntry!(context("legacy.rar", rar4), {
      entry: "folder/legacy.txt",
      maxBytes: 1024,
    });
    expect(fromRar4.name).toBe("legacy.txt");
    expect(new TextDecoder().decode(fromRar4.bytes)).toBe("stored RAR4 payload\n");

    await expect(
      extractor.openEntry!(context("archive.rar"), { entry: "资料/说明.txt", maxBytes: 4 }),
    ).rejects.toMatchObject({ code: "resource-limit" });

    await expect(
      extractor.openEntry!(context("archive.rar"), { entry: "missing.txt", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "target-not-found" });

    await expect(
      extractor.openEntry!(context("encrypted-headers.rar", encryptedHeadersRar5Fixture()), {
        entry: "secret.txt",
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: "encrypted-file" });

    await expect(
      extractor.openEntry!(context("encrypted-entry.rar", rar5Fixture().bytes), {
        entry: "资料/说明.txt",
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: "encrypted-file" });
  });

  it("inspects, reads, and opens entries from 7z archives", async () => {
    const info = await extractor.inspect(context("archive.7z"));
    expect(info.metadata).toMatchObject({ format: "7z", entryCount: 3, fileCount: 3 });
    expect(info.targets.map(({ id }) => id)).toEqual(
      expect.arrayContaining(["entries", "fields", "entry:docs/readme.txt", "entry:meta.json", "entry:docs/binary.bin"]),
    );

    const listing = await read("archive.7z");
    expect(listing.content).toContain("| docs/readme.txt | file | 53 |");
    expect(listing.content).toContain("| meta.json | file | 28 |");

    expect((await read("archive.7z", "entry:docs/readme.txt")).content).toBe("Hello from 7z archive!\nLine 2: UTF-8 测试内容。\n");
    expect((await read("archive.7z", "entry:docs/binary.bin")).content).toBe(
      "Binary member `docs/binary.bin` (16 bytes); content is not shown.",
    );

    const opened = await extractor.openEntry!(context("archive.7z"), {
      entry: "entry:meta.json",
      maxBytes: 1024,
    });
    expect(opened.name).toBe("meta.json");
    expect(new TextDecoder().decode(opened.bytes)).toBe('{"format":"7z","entries":2}\n');

    const bare = await extractor.openEntry!(context("archive.7z"), {
      entry: "docs/readme.txt",
      maxBytes: 1024,
    });
    expect(bare.name).toBe("readme.txt");
    expect(new TextDecoder().decode(bare.bytes)).toContain("Hello from 7z archive!");

    await expect(
      extractor.openEntry!(context("archive.7z"), { entry: "docs/readme.txt", maxBytes: 8 }),
    ).rejects.toMatchObject({ code: "resource-limit" });

    await expect(
      extractor.openEntry!(context("archive.7z"), { entry: "missing.txt", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "target-not-found" });

    const corrupted = new Uint8Array(readFileSync(resolve(EXAMPLES, "archive.7z")));
    corrupted[10] ^= 0xff;
    await expect(extractor.inspect(context("broken.7z", corrupted))).rejects.toMatchObject({ code: "invalid-file" });
  });

  it.each([
    ["archive.tar.bz2", "bzip2 + TAR"],
    ["archive.tar.xz", "XZ + TAR"],
    ["archive.tar.zst", "Zstandard + TAR"],
  ])("inspects, reads, and opens entries from %s", async (fileName, formatLabel) => {
    const info = await extractor.inspect(context(fileName));
    expect(info.metadata).toMatchObject({ format: formatLabel, kind: "archive" });
    expect(info.targets.map(({ id }) => id)).toEqual(
      expect.arrayContaining(["entries", "fields", "entry:payload/README.txt", "entry:payload/资料/说明.txt"]),
    );

    const listing = await read(fileName);
    expect(listing.content).toContain("payload/README.txt");
    expect(listing.content).toContain("payload/资料/说明.txt");

    expect((await read(fileName, "entry:payload/README.txt")).content).toContain("Anyfile archive metadata viewer example.");
    expect((await read(fileName, "entry:payload/资料/说明.txt")).content).toContain("不应读取其 payload");

    const opened = await extractor.openEntry!(context(fileName), {
      entry: "entry:payload/README.txt",
      maxBytes: 1024,
    });
    expect(opened.name).toBe("README.txt");
    expect(new TextDecoder().decode(opened.bytes)).toContain("Anyfile archive metadata viewer example.");

    const bare = await extractor.openEntry!(context(fileName), {
      entry: "payload/资料/说明.txt",
      maxBytes: 1024,
    });
    expect(bare.name).toBe("说明.txt");
    expect(new TextDecoder().decode(bare.bytes)).toContain("不应读取其 payload");

    await expect(
      extractor.openEntry!(context(fileName), { entry: "payload/README.txt", maxBytes: 8 }),
    ).rejects.toMatchObject({ code: "resource-limit" });

    await expect(
      extractor.openEntry!(context(fileName), { entry: "missing.txt", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "target-not-found" });
  });
});

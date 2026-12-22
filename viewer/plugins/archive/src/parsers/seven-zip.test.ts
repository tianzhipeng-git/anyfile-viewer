// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { importRuntime } from "@anyfile/runtime-assets";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";

import { RangeReader } from "../range-reader";
import type { IdentifiedFormat } from "../types";
import {
  SEVEN_ZIP_RUNTIME,
  buildSevenZipMetadata,
  listSevenZipEntries,
  parseSevenZipStartHeader,
  readSevenZipEntry,
  type SevenZipArchiveModule,
} from "./seven-zip";

const ARCHIVE_7Z = new Uint8Array(readFileSync(resolve(process.cwd(), "examples/archive.7z")));
const FORMAT: IdentifiedFormat = { id: "7z", extension: ".7z", magicMatched: true, compoundTar: false, containerOffset: 0 };

function mockModule(overrides: Partial<SevenZipArchiveModule> & { readonly errorText?: string }): SevenZipArchiveModule {
  const heap = new Uint8Array(64 * 1024);
  const errorText = overrides.errorText ?? "";
  return {
    HEAPU8: heap,
    UTF8ToString: (pointer) => (pointer === 999 ? errorText : pointer === 100 ? "secret.txt" : ""),
    _malloc: () => 16,
    _free: () => {},
    _open_archive: () => 0,
    _close_archive: () => {},
    _next_entry: () => 1,
    _entry_name: () => 100,
    _entry_size: () => 12,
    _entry_kind: () => 0o100000,
    _entry_link: () => 0,
    _entry_encrypted: () => 0,
    _read_entry: () => 0,
    _archive_error: () => 999,
    ...overrides,
  };
}

describe("7z parser", () => {
  it("parses start header and validates CRC and bounds", async () => {
    const reader = new RangeReader(new File([ARCHIVE_7Z], "archive.7z"), new AbortController().signal);
    const header = await parseSevenZipStartHeader(reader);
    expect(header.version).toMatch(/^0\.\d+$/);
    expect(header.nextHeaderSize).toBeGreaterThan(0);
    expect(["Header", "EncodedHeader"]).toContain(header.headerKind);

    const truncated = new RangeReader(new File([ARCHIVE_7Z.subarray(0, 16)], "short.7z"), new AbortController().signal);
    await expect(parseSevenZipStartHeader(truncated)).rejects.toMatchObject({ code: "invalid-file" });

    const badCrc = ARCHIVE_7Z.slice();
    badCrc[9] ^= 1;
    await expect(parseSevenZipStartHeader(new RangeReader(new File([badCrc], "bad-crc.7z"), new AbortController().signal)))
      .rejects.toMatchObject({ code: "invalid-file" });
  });

  it("handles header-encrypted and entry-encrypted 7z archives cleanly", async () => {
    const reader = new RangeReader(new File([ARCHIVE_7Z], "archive.7z"), new AbortController().signal);
    const startHeader = await parseSevenZipStartHeader(reader);

    const encryptedHeaderMod = mockModule({
      _next_entry: () => -25,
      errorText: "Header is encrypted (passphrase required)",
    });
    const listed = listSevenZipEntries(ARCHIVE_7Z, encryptedHeaderMod);
    expect(listed).toEqual({ entries: [], encryptedHeader: true });
    const meta = buildSevenZipMetadata(FORMAT, startHeader, listed);
    expect(meta.entries).toBeUndefined();
    expect(meta.limitation).toContain("加密");

    let step = 0;
    const encryptedEntryMod = mockModule({
      _next_entry: () => (step++ === 0 ? 0 : 1),
      _entry_encrypted: () => 1,
    });
    const listedEncrypted = listSevenZipEntries(ARCHIVE_7Z, encryptedEntryMod);
    expect(listedEncrypted.encryptedHeader).toBe(false);
    expect(listedEncrypted.entries[0]).toMatchObject({ path: "secret.txt", encrypted: true });

    step = 0;
    expect(() => readSevenZipEntry(ARCHIVE_7Z, encryptedEntryMod, "secret.txt", 1024, true)).toThrow("protected");
  });

  it("streams bounded prefixes with real libarchive WASM", async () => {
    const vendor = createNodeVendorAssets();
    const { default: create } = await importRuntime<{ default(options: Record<string, unknown>): Promise<SevenZipArchiveModule> }>(
      await vendor.url(`${SEVEN_ZIP_RUNTIME}comic-archive.js`),
    );
    const mod = await create({ wasmBinary: await vendor.bytes(`${SEVEN_ZIP_RUNTIME}comic-archive.wasm`), print: () => {}, printErr: () => {} });
    const prefix = readSevenZipEntry(ARCHIVE_7Z, mod, "docs/readme.txt", 10, false);
    expect(new TextDecoder().decode(prefix)).toBe("Hello from");
  });
});

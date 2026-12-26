import { ViewerError } from "@anyfile/viewer-protocol";

import { crc32, dangerousPath, formatBytes, hex, readUint64, view } from "../binary";
import type { RangeReader } from "../range-reader";
import type { ArchiveEntry, ArchiveMetadata, IdentifiedFormat, MetadataField } from "../types";

export const SEVEN_ZIP_RUNTIME = "comic-archive/3.8.9-anyfile.1/";
export const SEVEN_ZIP_SIZE_LIMIT = 128 * 1024 * 1024;
const MAX_ENTRIES = 100_000;
const MAX_PATH_BYTES = 16 * 1024;
const MAX_TOTAL_PATH_BYTES = 32 * 1024 * 1024;
const READ_CHUNK_BYTES = 64 * 1024;
const SIGNATURE = Uint8Array.of(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c);

export interface SevenZipArchiveModule {
  HEAPU8: Uint8Array;
  UTF8ToString(pointer: number): string;
  _malloc(size: number): number;
  _free(pointer: number): void;
  _open_archive(pointer: number, size: number, kind: number): number;
  _close_archive(): void;
  _next_entry(): number;
  _entry_name(): number;
  _entry_size(): number;
  _entry_kind(): number;
  _entry_link(): number;
  _entry_encrypted(): number;
  _read_entry(pointer: number, size: number): number;
  _archive_error(): number;
}

export interface SevenZipStartHeader {
  readonly version: string;
  readonly startHeaderCrc: number;
  readonly nextHeaderOffset: number;
  readonly nextHeaderSize: number;
  readonly nextHeaderCrc: number;
  readonly headerKind: string;
}

export interface SevenZipListResult {
  readonly entries: readonly ArchiveEntry[];
  readonly encryptedHeader: boolean;
}

function classifyError(mod: SevenZipArchiveModule): "protected" | "resource-limit" | "invalid-file" {
  const message = mod.UTF8ToString(mod._archive_error());
  if (/encrypt|passphrase|password/i.test(message)) return "protected";
  if (/memory|alloc/i.test(message)) return "resource-limit";
  return "invalid-file";
}

function entryType(kind: number, isLink: boolean): string {
  if (kind === 0o40000) return "目录";
  if (isLink || kind === 0o120000) return "符号链接";
  return "文件";
}

export async function parseSevenZipStartHeader(reader: RangeReader): Promise<SevenZipStartHeader> {
  if (reader.size < 32) throw new ViewerError("invalid-file", "7z 文件头已截断。");
  const header = await reader.read(0, 32, "header");
  if (!SIGNATURE.every((byte, index) => header[index] === byte)) {
    throw new ViewerError("invalid-file", "文件中未找到有效的 7z 签名。");
  }
  const dv = view(header);
  const startHeaderCrc = dv.getUint32(8, true);
  if (crc32(header.subarray(12, 32)) !== startHeaderCrc) {
    throw new ViewerError("invalid-file", "7z 起始头 CRC 校验失败。");
  }
  const nextHeaderOffset = readUint64(dv, 12, true);
  const nextHeaderSize = readUint64(dv, 20, true);
  const nextHeaderCrc = dv.getUint32(28, true);
  const headerEnd = 32 + nextHeaderOffset + nextHeaderSize;
  if (!Number.isSafeInteger(headerEnd) || headerEnd > reader.size) {
    throw new ViewerError("invalid-file", "7z 下一头部偏移超出文件长度。");
  }
  let headerKind = "空头";
  if (nextHeaderSize > 0) {
    const tag = (await reader.read(32 + nextHeaderOffset, 1, "index"))[0];
    headerKind = tag === 0x01 ? "Header" : tag === 0x17 ? "EncodedHeader" : hex(tag, 2);
  }
  return {
    version: `${header[6]}.${header[7]}`,
    startHeaderCrc,
    nextHeaderOffset,
    nextHeaderSize,
    nextHeaderCrc,
    headerKind,
  };
}

export function listSevenZipEntries(bytes: Uint8Array, mod: SevenZipArchiveModule): SevenZipListResult {
  const pointer = mod._malloc(bytes.length);
  if (!pointer) throw new Error("resource-limit");
  const entries: ArchiveEntry[] = [];
  const encoder = new TextEncoder();
  let totalPathBytes = 0;
  try {
    mod.HEAPU8.set(bytes, pointer);
    const openStatus = mod._open_archive(pointer, bytes.length, 7);
    if (openStatus < 0) {
      const code = classifyError(mod);
      if (code === "protected") return { entries: [], encryptedHeader: true };
      throw new Error(code);
    }
    while (true) {
      const status = mod._next_entry();
      if (status === 1) break;
      if (status < 0) {
        const code = classifyError(mod);
        if (code === "protected") return { entries: [], encryptedHeader: true };
        throw new Error(code);
      }
      if (entries.length >= MAX_ENTRIES) throw new Error("resource-limit");
      const path = mod.UTF8ToString(mod._entry_name());
      const pathBytes = encoder.encode(path).byteLength;
      if (!path || pathBytes > MAX_PATH_BYTES) throw new Error("resource-limit");
      totalPathBytes += pathBytes;
      if (totalPathBytes > MAX_TOTAL_PATH_BYTES) throw new Error("resource-limit");
      const kind = mod._entry_kind();
      const isLink = Boolean(mod._entry_link());
      const type = entryType(kind, isLink);
      const rawSize = mod._entry_size();
      const size = type === "目录" ? undefined : Number.isSafeInteger(rawSize) && rawSize >= 0 ? rawSize : undefined;
      entries.push({
        path,
        type,
        size,
        encrypted: Boolean(mod._entry_encrypted()),
        dangerousPath: dangerousPath(path),
      });
    }
    return { entries, encryptedHeader: false };
  } finally {
    mod._close_archive();
    mod._free(pointer);
  }
}

export function readLibarchiveEntry(
  bytes: Uint8Array,
  mod: SevenZipArchiveModule,
  kind: 4 | 5 | 7,
  targetPath: string,
  cap: number,
  strictCap: boolean,
): Uint8Array<ArrayBuffer> {
  const pointer = mod._malloc(bytes.length);
  const buffer = mod._malloc(READ_CHUNK_BYTES);
  if (!pointer || !buffer) {
    if (pointer) mod._free(pointer);
    if (buffer) mod._free(buffer);
    throw new Error("resource-limit");
  }
  try {
    mod.HEAPU8.set(bytes, pointer);
    if (mod._open_archive(pointer, bytes.length, kind) < 0) {
      throw new Error(classifyError(mod));
    }
    while (true) {
      const status = mod._next_entry();
      if (status === 1) break;
      if (status < 0) throw new Error(classifyError(mod));
      const path = mod.UTF8ToString(mod._entry_name());
      if (path !== targetPath && path.replaceAll("\\", "/") !== targetPath) continue;
      if (mod._entry_kind() !== 0o100000 || mod._entry_link()) continue;
      if (mod._entry_encrypted()) throw new Error("protected");
      const declaredSize = mod._entry_size();
      if (strictCap && declaredSize > cap) throw new Error("resource-limit");
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const count = mod._read_entry(buffer, READ_CHUNK_BYTES);
        if (count < 0) throw new Error(classifyError(mod));
        if (count === 0) break;
        if (strictCap && total + count > cap) throw new Error("resource-limit");
        const take = Math.min(count, cap - total);
        if (take > 0) {
          chunks.push(mod.HEAPU8.slice(buffer, buffer + take));
          total += take;
        }
        if (!strictCap && total >= cap) break;
      }
      const output = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        output.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return output;
    }
    throw new Error("target-not-found");
  } finally {
    mod._close_archive();
    mod._free(pointer);
    mod._free(buffer);
  }
}

export function readSevenZipEntry(
  bytes: Uint8Array,
  mod: SevenZipArchiveModule,
  targetPath: string,
  cap: number,
  strictCap: boolean,
): Uint8Array<ArrayBuffer> {
  return readLibarchiveEntry(bytes, mod, 7, targetPath, cap, strictCap);
}

export function buildSevenZipMetadata(
  format: IdentifiedFormat,
  startHeader: SevenZipStartHeader,
  listed: SevenZipListResult,
): ArchiveMetadata {
  const fields: MetadataField[] = [
    { label: "7z 版本", value: startHeader.version },
    { label: "头部类型", value: startHeader.headerKind },
    { label: "下一头部偏移", value: `${formatBytes(32 + startHeader.nextHeaderOffset)} 字节` },
    { label: "下一头部大小", value: `${formatBytes(startHeader.nextHeaderSize)} 字节` },
    { label: "头部 CRC", value: hex(startHeader.nextHeaderCrc) },
  ];
  if (listed.encryptedHeader) {
    fields.push({ label: "文件头加密", value: "是" });
  } else {
    fields.push({ label: "条目数", value: formatBytes(listed.entries.length) });
    const encryptedCount = listed.entries.filter((entry) => entry.encrypted).length;
    if (encryptedCount > 0) {
      fields.push({ label: "加密条目数", value: formatBytes(encryptedCount) });
    }
  }
  return {
    format: "7z",
    kind: "archive",
    detectedBy: format.magicMatched ? `扩展名 ${format.extension} 与 7z 签名一致` : "按 7z 签名识别",
    fields,
    ...(listed.encryptedHeader
      ? { limitation: "7z 文件头已加密，无法在不解密的情况下列出归档目录。" }
      : { entries: listed.entries }),
  };
}

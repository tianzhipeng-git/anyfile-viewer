import { ViewerError } from "@anyfile/viewer-protocol";

import {
  EOCD_SIGNATURE,
  MAX_ZIP_COMMENT_LENGTH,
  ZIP64_EOCD_SIGNATURE,
  ZIP64_LOCATOR_SIGNATURE,
} from "./eocd";

const MAX_RECORDS = 100_000;

export type Region = {
  readonly start: number;
  readonly bytes: Uint8Array;
};

export type ZipDirectory = {
  readonly directoryOffset: number;
  readonly directoryLength: number;
  readonly entryCount: number;
  readonly eocd: Region;
  readonly extraRegions: readonly Region[];
  readonly comment: Uint8Array;
  readonly zip64: boolean;
  readonly split: boolean;
};

export interface ZipLayoutReader {
  readonly size: number;
  read(start: number, length: number, purpose: "header" | "trailer" | "directory"): Promise<Uint8Array>;
  throwIfAborted(): void;
}

export interface ZipDirectoryLayoutOptions {
  readonly maxDirectoryLength?: number;
  readonly maxZip64RecordLength?: number;
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function readUint64(data: DataView, offset: number): number {
  const value = data.getBigUint64(offset, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ViewerError("resource-limit", "元数据中的 64 位数值超出浏览器安全范围。");
  }
  return Number(value);
}

async function locateEocd(reader: ZipLayoutReader): Promise<Region> {
  if (reader.size < 22) throw new ViewerError("invalid-file", "ZIP EOCD 已截断。");
  const directOffset = reader.size - 22;
  const directBytes = await reader.read(directOffset, 22, "trailer");
  const directView = view(directBytes);
  if (directView.getUint32(0, true) === EOCD_SIGNATURE && directView.getUint16(20, true) === 0) {
    return { start: directOffset, bytes: directBytes };
  }

  const tailStart = Math.max(0, reader.size - 22 - MAX_ZIP_COMMENT_LENGTH);
  const tail = await reader.read(tailStart, reader.size - tailStart, "trailer");
  const tailView = view(tail);
  for (let offset = tail.length - 23; offset >= 0; offset -= 1) {
    if (tailView.getUint32(offset, true) !== EOCD_SIGNATURE) continue;
    const length = tailView.getUint16(offset + 20, true);
    if (offset + 22 + length !== tail.length) continue;
    return { start: tailStart + offset, bytes: tail.subarray(offset) };
  }
  throw new ViewerError("invalid-file", "找不到 ZIP 中央目录尾记录。");
}

export async function readDirectoryLayout(
  reader: ZipLayoutReader,
  options?: ZipDirectoryLayoutOptions,
): Promise<ZipDirectory> {
  const maxDirectoryLength = options?.maxDirectoryLength ?? 64 * 1024 * 1024;
  const maxZip64RecordLength = options?.maxZip64RecordLength ?? 64 * 1024 * 1024;
  const eocd = await locateEocd(reader);
  const data = view(eocd.bytes);
  let directoryLength = data.getUint32(12, true);
  let directoryOffset = data.getUint32(16, true);
  let entryCount = data.getUint16(10, true);
  const disk = data.getUint16(4, true);
  const directoryDisk = data.getUint16(6, true);
  const entriesOnDisk = data.getUint16(8, true);
  let split = disk !== 0 || directoryDisk !== 0 || entriesOnDisk !== entryCount;
  const extraRegions: Region[] = [];
  let zip64 = false;

  const requiresZip64 = directoryLength === 0xffffffff || directoryOffset === 0xffffffff ||
    entryCount === 0xffff || directoryDisk === 0xffff;
  if (requiresZip64) {
    zip64 = true;
    if (eocd.start < 20) throw new ViewerError("invalid-file", "ZIP64 locator 已截断。");
    const locator: Region = { start: eocd.start - 20, bytes: await reader.read(eocd.start - 20, 20, "trailer") };
    extraRegions.push(locator);
    const locatorView = view(locator.bytes);
    if (locatorView.getUint32(0, true) !== ZIP64_LOCATOR_SIGNATURE) {
      throw new ViewerError("invalid-file", "找不到 ZIP64 locator。");
    }
    const zip64Offset = readUint64(locatorView, 8);
    const fixed = await reader.read(zip64Offset, 56, "trailer");
    const fixedView = view(fixed);
    if (fixedView.getUint32(0, true) !== ZIP64_EOCD_SIGNATURE) {
      throw new ViewerError("invalid-file", "ZIP64 EOCD 签名无效。");
    }
    const recordLength = readUint64(fixedView, 4) + 12;
    if (recordLength < 56 || recordLength > maxZip64RecordLength) {
      throw new ViewerError("resource-limit", "ZIP64 EOCD 超过安全上限。");
    }
    const record = recordLength === 56 ? fixed : await reader.read(zip64Offset, recordLength, "trailer");
    extraRegions.push({ start: zip64Offset, bytes: record });
    const recordView = view(record);
    split ||= recordView.getUint32(16, true) !== 0 || recordView.getUint32(20, true) !== 0 ||
      readUint64(recordView, 24) !== readUint64(recordView, 32);
    entryCount = readUint64(recordView, 32);
    directoryLength = readUint64(recordView, 40);
    directoryOffset = readUint64(recordView, 48);
  }

  if (entryCount > MAX_RECORDS) throw new ViewerError("resource-limit", "ZIP 条目超过 10 万条上限。");
  if (directoryLength > maxDirectoryLength) throw new ViewerError("resource-limit", "ZIP 中央目录超过安全上限。");
  if (!Number.isSafeInteger(directoryOffset + directoryLength) || directoryOffset + directoryLength > reader.size) {
    throw new ViewerError("invalid-file", "ZIP 中央目录偏移超出文件范围。");
  }
  return {
    directoryOffset,
    directoryLength,
    entryCount,
    eocd,
    extraRegions,
    comment: eocd.bytes.subarray(22),
    zip64,
    split,
  };
}

import { inflateSync } from "fflate";
import { ViewerError } from "@anyfile/viewer-protocol";
import { SCENE_3D_LIMITS } from "./types";

const EOCD_SIGNATURE = 0x06054b50;
const CD_SIGNATURE = 0x02014b50;
const LFH_SIGNATURE = 0x04034b50;
const MAX_EOCD_SEARCH = 65557;

export interface ZipEntryInfo {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export interface BoundedZipResult {
  entries: Map<string, Uint8Array<ArrayBuffer>>;
  orderedNames: string[];
  entryCount: number;
  skippedEntries: number;
}

function findEocdOffset(bytes: Uint8Array): number {
  const minOffset = Math.max(0, bytes.byteLength - MAX_EOCD_SEARCH);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = bytes.byteLength - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === EOCD_SIGNATURE) {
      const commentLen = view.getUint16(i + 20, true);
      if (i + 22 + commentLen === bytes.byteLength) return i;
    }
  }
  return -1;
}

function normalizeZipEntryPath(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/^\/+/, "");
}

/**
 * Parses and extracts a USDZ ZIP archive with strict bounds on entry count,
 * single-entry uncompressed size, total uncompressed size, and compression ratio.
 */
export function extractBoundedZip(
  bytes: Uint8Array,
  filter?: (name: string, index: number) => boolean,
): BoundedZipResult {
  if (bytes.byteLength < 22) {
    throw new ViewerError("invalid-file", "Truncated or invalid USDZ archive.");
  }
  const eocdOffset = findEocdOffset(bytes);
  if (eocdOffset < 0) {
    throw new ViewerError("invalid-file", "Missing ZIP End of Central Directory in USDZ archive.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (totalEntries === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new ViewerError("resource-limit", "ZIP64 USDZ archives exceed the viewer budget.");
  }
  if (totalEntries > SCENE_3D_LIMITS.maxUsdzEntries) {
    throw new ViewerError(
      "resource-limit",
      `USDZ archive exceeds the ${SCENE_3D_LIMITS.maxUsdzEntries}-entry limit.`,
    );
  }
  if (cdOffset + cdSize > bytes.byteLength) {
    throw new ViewerError("invalid-file", "Corrupt ZIP central directory in USDZ archive.");
  }

  const decoder = new TextDecoder();
  const entries = new Map<string, Uint8Array<ArrayBuffer>>();
  const orderedNames: string[] = [];
  let cursor = cdOffset;
  let totalUncompressed = 0;
  let skippedEntries = 0;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > cdOffset + cdSize) {
      throw new ViewerError("invalid-file", "Truncated central directory entry in USDZ archive.");
    }
    if (view.getUint32(cursor, true) !== CD_SIGNATURE) {
      throw new ViewerError("invalid-file", "Invalid central directory signature in USDZ archive.");
    }
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nameEnd = cursor + 46 + nameLen;
    const nextCursor = nameEnd + extraLen + commentLen;
    if (nextCursor > cdOffset + cdSize) {
      throw new ViewerError("invalid-file", "Central directory entry extends past archive bounds.");
    }
    const name = normalizeZipEntryPath(decoder.decode(bytes.subarray(cursor + 46, nameEnd)));
    cursor = nextCursor;

    if (!name || name.endsWith("/")) continue;
    orderedNames.push(name);

    if (filter && !filter(name, orderedNames.length - 1)) {
      skippedEntries += 1;
      continue;
    }

    if ((flags & 0x01) !== 0) {
      throw new ViewerError("invalid-file", "Encrypted USDZ archives are not supported.");
    }
    if (uncompressedSize > SCENE_3D_LIMITS.maxUsdzEntryBytes) {
      throw new ViewerError(
        "resource-limit",
        `USDZ entry "${name}" exceeds the ${SCENE_3D_LIMITS.maxUsdzEntryBytes / (1024 * 1024)} MiB entry limit.`,
      );
    }
    if (method !== 0 && compressedSize > 0 && uncompressedSize / compressedSize > SCENE_3D_LIMITS.maxUsdzCompressionRatio) {
      throw new ViewerError("resource-limit", `USDZ entry "${name}" exceeds the compression ratio budget.`);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > SCENE_3D_LIMITS.maxUsdzTotalBytes) {
      throw new ViewerError(
        "resource-limit",
        `USDZ archive uncompressed size exceeds the ${SCENE_3D_LIMITS.maxUsdzTotalBytes / (1024 * 1024)} MiB budget.`,
      );
    }

    if (localHeaderOffset + 30 > bytes.byteLength || view.getUint32(localHeaderOffset, true) !== LFH_SIGNATURE) {
      throw new ViewerError("invalid-file", `Invalid local file header for "${name}".`);
    }
    const lfhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lfhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.byteLength) {
      throw new ViewerError("invalid-file", `USDZ entry "${name}" data extends past end of file.`);
    }

    const rawSlice = bytes.subarray(dataStart, dataEnd);
    let data: Uint8Array<ArrayBuffer>;
    if (method === 0) {
      if (compressedSize !== uncompressedSize) {
        throw new ViewerError("invalid-file", `Stored USDZ entry "${name}" has mismatched sizes.`);
      }
      data = new Uint8Array(new ArrayBuffer(uncompressedSize));
      data.set(rawSlice);
    } else if (method === 8) {
      try {
        const out = new Uint8Array(new ArrayBuffer(uncompressedSize));
        const inflated = inflateSync(rawSlice, { out });
        if (inflated.byteLength !== uncompressedSize) {
          throw new ViewerError("invalid-file", `Decompressed size mismatch for "${name}".`);
        }
        data = out;
      } catch (error) {
        if (error instanceof ViewerError) throw error;
        throw new ViewerError("invalid-file", `Failed to decompress USDZ entry "${name}".`, { cause: error });
      }
    } else {
      throw new ViewerError("invalid-file", `Unsupported ZIP compression method (${method}) in USDZ entry "${name}".`);
    }

    entries.set(name, data);
  }

  return {
    entries,
    orderedNames,
    entryCount: orderedNames.length,
    skippedEntries,
  };
}

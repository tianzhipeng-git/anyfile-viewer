/**
 * ISO 9660 (ECMA-119) volume and directory reader.
 *
 * Reads sector-by-sector through a caller-provided reader so the browser and Agent
 * hosts share one implementation over `File.slice()` / `BinarySource` without ever
 * loading the whole image. Joliet (SVD, type 2) names are preferred when present.
 */

const SECTOR_SIZE = 2048;
const VOLUME_DESCRIPTOR_START = 16 * SECTOR_SIZE;
const MAX_VOLUME_DESCRIPTORS = 32;
/** A single directory extent, or the total tree we walk, must stay within budget. */
const MAX_DIRECTORY_BYTES = 64 * 1024 * 1024;
const MAX_TREE_ENTRIES = 100_000;
const MAX_DIRECTORY_DEPTH = 64;

export type IsoReader = (offset: number, length: number) => Promise<Uint8Array>;

export type IsoEntry = {
  /** Full path with "/" separators, rooted at the volume root (no leading slash). */
  readonly path: string;
  readonly name: string;
  readonly type: "file" | "directory";
  readonly size: number;
  readonly extentLba: number;
  readonly modified?: Date;
  readonly hidden: boolean;
  /** Multi-extent flag (file continues in the next record with the same name). */
  readonly multiExtent?: boolean;
};

export type IsoVolume = {
  readonly volumeLabel: string;
  readonly systemIdentifier: string;
  readonly volumeSetIdentifier: string;
  readonly publisher: string;
  readonly dataPreparer: string;
  readonly applicationIdentifier: string;
  readonly joliet: boolean;
  readonly blockSize: number;
  readonly blockCount: number;
  readonly totalBytes: number;
  /** Bytes actually present in the image (may be less than blockCount * blockSize). */
  readonly sizeBytes: number;
  readonly creationDate?: Date;
  readonly modificationDate?: Date;
};

export type IsoImage = {
  readonly volume: IsoVolume;
  readonly entries: readonly IsoEntry[];
  readonly rootLba: number;
  readonly rootSize: number;
};

export class IsoParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IsoParseError";
  }
}

function decodeAscii(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
}

/** Strips ISO trailing spaces and the "0x00 / ';N'" version suffix from an identifier. */
function normalizeIdentifier(raw: string): string {
  const trimmed = raw.replace(/[\s\0]+$/, "");
  return trimmed.replace(/;\d+$/, "");
}

function bothEndian16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function bothEndian32(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)
  ) >>> 0;
}

/** ECMA-119 9.1.5: 17-byte "dir record date" is YY MM DD HH MM SS TZ (offset 15 mins from GMT). */
function readRecordDate(bytes: Uint8Array, offset: number): Date | undefined {
  const year = bytes[offset] + 1900;
  const month = bytes[offset + 1];
  const day = bytes[offset + 2];
  const hour = bytes[offset + 3];
  const minute = bytes[offset + 4];
  const second = bytes[offset + 5];
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const tzOffset = bytes[offset + 6]; // signed, in 15-minute intervals
  const signedOffset = tzOffset > 127 ? tzOffset - 256 : tzOffset;
  const utc = Date.UTC(year, month - 1, day, hour, minute, second) - signedOffset * 15 * 60 * 1000;
  const date = new Date(utc);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function decodeJoliet(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
  }
  return out;
}

function decodeString(bytes: Uint8Array, joliet: boolean): string {
  return joliet ? decodeJoliet(bytes) : decodeAscii(bytes);
}

type DirectoryRecord = {
  readonly length: number;
  readonly lba: number;
  readonly size: number;
  readonly flags: number;
  readonly name: string;
  readonly modified?: Date;
};

function parseDirectoryRecord(bytes: Uint8Array, offset: number, joliet: boolean): DirectoryRecord | undefined {
  const length = bytes[offset];
  if (length < 34 || offset + length > bytes.length) return undefined;
  const flags = bytes[offset + 25];
  const nameLength = bytes[offset + 32];
  const nameBytes = bytes.subarray(offset + 33, offset + 33 + nameLength);
  const isSpecial = nameLength === 1 && (nameBytes[0] === 0 || nameBytes[0] === 1);
  const name = isSpecial ? (nameBytes[0] === 0 ? "." : "..") : normalizeIdentifier(decodeString(nameBytes, joliet));
  return {
    length,
    lba: bothEndian32(bytes, offset + 2),
    size: bothEndian32(bytes, offset + 10),
    flags,
    name,
    modified: readRecordDate(bytes, offset + 18),
  };
}

export type IsoVolumeDescriptor = {
  readonly volume: Omit<IsoVolume, "sizeBytes">;
  readonly rootLba: number;
  readonly rootSize: number;
};

/** Parses the volume descriptor set starting at sector 16. Primary + optional Joliet SVD. */
export async function readVolumeDescriptors(reader: IsoReader, fileSize: number): Promise<IsoVolumeDescriptor> {
  let primary: { bytes: Uint8Array } | undefined;
  let joliet: { bytes: Uint8Array } | undefined;
  for (let index = 0; index < MAX_VOLUME_DESCRIPTORS; index += 1) {
    const offset = VOLUME_DESCRIPTOR_START + index * SECTOR_SIZE;
    if (offset + SECTOR_SIZE > fileSize) break;
    const sector = await reader(offset, SECTOR_SIZE);
    if (sector.length < 7 || decodeAscii(sector.subarray(1, 6)) !== "CD001") {
      throw new IsoParseError("Missing CD001 volume descriptor signature.");
    }
    const type = sector[0];
    if (type === 1) primary = { bytes: sector };
    else if (type === 2) joliet = { bytes: sector };
    else if (type === 255) break;
    else if (index === 0) throw new IsoParseError("The first volume descriptor is not a primary descriptor.");
  }
  if (!primary) throw new IsoParseError("No primary volume descriptor found.");
  const chosen = joliet ?? primary;
  const jolietNames = Boolean(joliet);
  const bytes = chosen.bytes;

  const blockSize = bothEndian16(bytes, 128) || SECTOR_SIZE;
  const blockCount = bothEndian32(bytes, 80);
  const totalBytes = blockCount * blockSize;
  const volume: Omit<IsoVolume, "sizeBytes"> = {
    volumeLabel: normalizeIdentifier(decodeString(bytes.subarray(40, 72), jolietNames)),
    systemIdentifier: decodeString(bytes.subarray(8, 40), jolietNames).replace(/[\s\0]+$/, ""),
    volumeSetIdentifier: decodeString(bytes.subarray(190, 318), jolietNames).replace(/[\s\0]+$/, ""),
    publisher: decodeString(bytes.subarray(318, 446), jolietNames).replace(/[\s\0]+$/, ""),
    dataPreparer: decodeString(bytes.subarray(446, 574), jolietNames).replace(/[\s\0]+$/, ""),
    applicationIdentifier: decodeString(bytes.subarray(574, 702), jolietNames).replace(/[\s\0]+$/, ""),
    joliet: jolietNames,
    blockSize,
    blockCount,
    totalBytes,
    creationDate: readRecordDate(bytes, 813),
    modificationDate: readRecordDate(bytes, 830),
  };

  const rootRecord = parseDirectoryRecord(bytes, 156, jolietNames);
  if (!rootRecord) throw new IsoParseError("Missing root directory record.");
  return { volume, rootLba: rootRecord.lba, rootSize: rootRecord.size };
}

/** Walks every directory extent from the root record, returning a flat entry list. */
export async function readDirectoryTree(
  reader: IsoReader,
  root: { lba: number; size: number },
  blockSize: number,
  joliet: boolean,
  signal?: AbortSignal,
): Promise<IsoEntry[]> {
  const entries: IsoEntry[] = [];
  const visited = new Set<number>();
  let totalDirBytes = 0;

  const readExtent = async (lba: number, size: number): Promise<Uint8Array> => {
    if (size <= 0 || size > MAX_DIRECTORY_BYTES) {
      throw new IsoParseError(`Directory extent size ${size} is outside the supported range.`);
    }
    totalDirBytes += size;
    if (totalDirBytes > MAX_DIRECTORY_BYTES) {
      throw new IsoParseError(`Directory tree exceeds the ${MAX_DIRECTORY_BYTES} byte budget.`);
    }
    return reader(lba * blockSize, size);
  };

  const walk = async (lba: number, size: number, prefix: string, depth: number) => {
    if (depth > MAX_DIRECTORY_DEPTH) throw new IsoParseError("Directory nesting is too deep.");
    if (visited.has(lba)) return; // Guard against loops in malformed images.
    visited.add(lba);
    const bytes = await readExtent(lba, size);
    let offset = 0;
    while (offset < bytes.length) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const recordLength = bytes[offset];
      if (recordLength === 0) {
        // Zero length means "advance to the next sector boundary".
        offset = (Math.floor(offset / blockSize) + 1) * blockSize;
        continue;
      }
      const record = parseDirectoryRecord(bytes, offset, joliet);
      if (!record) break;
      offset += record.length;
      if (record.name === "." || record.name === "..") continue;
      const path = prefix ? `${prefix}/${record.name}` : record.name;
      const isDirectory = (record.flags & 0x02) !== 0;
      if (entries.length >= MAX_TREE_ENTRIES) throw new IsoParseError("Directory tree exceeds the entry budget.");
      entries.push({
        path,
        name: record.name,
        type: isDirectory ? "directory" : "file",
        size: record.size,
        extentLba: record.lba,
        modified: record.modified,
        hidden: (record.flags & 0x01) !== 0,
        multiExtent: (record.flags & 0x80) !== 0 || undefined,
      });
      if (isDirectory) await walk(record.lba, record.size, path, depth + 1);
    }
  };

  await walk(root.lba, root.size, "", 0);
  return entries;
}

export async function readIsoImage(reader: IsoReader, fileSize: number, signal?: AbortSignal): Promise<IsoImage> {
  const descriptor = await readVolumeDescriptors(reader, fileSize);
  const entries = await readDirectoryTree(
    reader,
    { lba: descriptor.rootLba, size: descriptor.rootSize },
    descriptor.volume.blockSize,
    descriptor.volume.joliet,
    signal,
  );
  return {
    volume: { ...descriptor.volume, sizeBytes: fileSize },
    entries,
    rootLba: descriptor.rootLba,
    rootSize: descriptor.rootSize,
  };
}

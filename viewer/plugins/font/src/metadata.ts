import { isViewerAbortError, readStreamBounded } from "@anyfile/viewer-protocol";
import { parseFontDirectory, type FontDirectory, type FontTable } from "./directory";

export interface FontInfo {
  readonly metadata: FontMetadata;
  readonly tables: readonly FontTable[];
}

export interface FontMetadata {
  readonly family?: string;
  readonly subfamily?: string;
  readonly fullName?: string;
  readonly version?: string;
  readonly unitsPerEm?: number;
  readonly glyphs?: number;
  readonly weight?: number;
  readonly italic?: boolean;
}

export type FontRangeReader = (offset: number, length: number) => Promise<Uint8Array>;

/** The table directory lives in the first kilobytes; 64 KiB covers up to MAX_TABLES for SFNT/WOFF/WOFF2. */
export const FONT_HEADER_BYTES = 64 * 1024;
export const MAX_TABLE_BYTES = 1024 * 1024;
const MAX_NAME_CHARS = 200;

const utf16 = new TextDecoder("utf-16be");
const macRoman = new TextDecoder("macintosh");

const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_NAME_CHARS);

export async function readFontTable(
  readRange: FontRangeReader,
  directory: FontDirectory,
  tag: string,
  signal?: AbortSignal,
): Promise<Uint8Array | null> {
  const table = directory.tables.find((item) => item.tag === tag);
  // WOFF2 tables are Brotli-compressed with per-table transforms; the table directory is all we report.
  if (!table || directory.container === "woff2" || table.origLength > MAX_TABLE_BYTES) return null;
  if (table.length === 0) return new Uint8Array(0);
  const stored = await readRange(table.offset, table.length);
  if (stored.byteLength !== table.length) return null;
  if (table.length === table.origLength) return stored;
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const stream = new Blob([new Uint8Array(stored)]).stream().pipeThrough(new DecompressionStream("deflate"));
    const data = await readStreamBounded(stream, table.origLength, signal);
    return data.byteLength === table.origLength ? data : null;
  } catch (error) {
    if (error instanceof RangeError || isViewerAbortError(error)) throw error;
    return null;
  }
}

function readNames(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(2), storage = view.getUint16(4);
  if (view.getUint16(0) > 1 || count < 1 || count > 4096 || 6 + count * 12 > bytes.byteLength) return new Map<number, string>();
  const best = new Map<number, { rank: number; value: string }>();
  for (let index = 0; index < count; index++) {
    const record = 6 + index * 12;
    const platform = view.getUint16(record), encoding = view.getUint16(record + 2), nameId = view.getUint16(record + 6);
    const length = view.getUint16(record + 8), start = storage + view.getUint16(record + 10);
    if (length === 0 || length > 512 || start + length > bytes.byteLength) continue;
    const decoder = platform === 3 && (encoding === 0 || encoding === 1) ? utf16 : platform === 0 ? utf16 : platform === 1 && encoding === 0 ? macRoman : null;
    if (!decoder) continue;
    const value = clean(decoder.decode(bytes.subarray(start, start + length)));
    if (!value) continue;
    const rank = platform === 3 && encoding === 1 ? 3 : platform === 0 ? 2 : platform === 3 ? 1 : 0;
    const current = best.get(nameId);
    if (!current || rank > current.rank) best.set(nameId, { rank, value });
  }
  return new Map([...best].map(([nameId, item]) => [nameId, item.value]));
}

function readHead(bytes: Uint8Array) {
  if (bytes.byteLength < 54) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(12) !== 0x5f0f3cf5) return undefined;
  const unitsPerEm = view.getUint16(18);
  return {
    unitsPerEm: unitsPerEm >= 16 && unitsPerEm <= 16384 ? unitsPerEm : undefined,
    italic: (view.getUint16(44) & 2) === 2,
  };
}

function readMaxp(bytes: Uint8Array) {
  if (bytes.byteLength < 6) return undefined;
  const glyphs = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(4);
  return glyphs > 0 ? glyphs : undefined;
}

function readOs2(bytes: Uint8Array) {
  if (bytes.byteLength < 64) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const weight = view.getUint16(4);
  return { weight: weight >= 1 && weight <= 1000 ? weight : undefined, italic: (view.getUint16(62) & 1) === 1 };
}

export function parseFontMetadataFromTables(
  directory: FontDirectory,
  tables: {
    readonly name: Uint8Array | null;
    readonly head: Uint8Array | null;
    readonly maxp: Uint8Array | null;
    readonly os2: Uint8Array | null;
  },
): FontInfo {
  const names = tables.name ? readNames(tables.name) : new Map<number, string>();
  const headInfo = tables.head ? readHead(tables.head) : undefined;
  const os2Info = tables.os2 ? readOs2(tables.os2) : undefined;
  return {
    tables: directory.tables,
    metadata: {
      family: names.get(16) ?? names.get(1),
      subfamily: names.get(17) ?? names.get(2),
      fullName: names.get(4),
      version: names.get(5),
      unitsPerEm: headInfo?.unitsPerEm,
      glyphs: tables.maxp ? readMaxp(tables.maxp) : undefined,
      weight: os2Info?.weight,
      italic: os2Info?.italic ?? headInfo?.italic,
    },
  };
}

/**
 * Read the display metadata of a font that already passed `parseFontDirectory`.
 * Missing or unreadable tables degrade to partial metadata instead of failing the open.
 */
export async function readFont(bytes: Uint8Array, fileSize: number, signal?: AbortSignal): Promise<FontInfo> {
  const directory = parseFontDirectory(bytes, fileSize);
  if (!directory) throw new Error("Invalid font directory");
  const readRange: FontRangeReader = async (offset, length) => bytes.subarray(offset, offset + length);
  const [name, head, maxp, os2] = await Promise.all([
    readFontTable(readRange, directory, "name", signal),
    readFontTable(readRange, directory, "head", signal),
    readFontTable(readRange, directory, "maxp", signal),
    readFontTable(readRange, directory, "OS/2", signal),
  ]);
  return parseFontMetadataFromTables(directory, { name, head, maxp, os2 });
}

export { parseFontDirectory };
export type { FontDirectory, FontTable };

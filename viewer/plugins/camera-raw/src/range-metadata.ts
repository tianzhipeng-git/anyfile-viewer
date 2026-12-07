import { abortError, type BinarySource, type JsonValue } from "@anyfile/viewer-protocol";
import type { RawFormat } from "./probe-format";

const MAX_IFD_ENTRIES = 512;
const MAX_SUB_IFDS = 8;
const MAX_TEXT_BYTES = 1024;
const TIFF_FORMATS = new Set<RawFormat>(["DNG", "CR2", "NEF", "NRW", "ARW", "SR2", "SRF", "ORF", "PEF", "RWL", "RAW", "RW2"]);
const CFA_LETTERS = ["R", "G", "B", "C", "M", "Y", "W"];
const TYPE_SIZES: Readonly<Record<number, number>> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

const round4 = (n: number | undefined) => (n !== undefined && Number.isFinite(n) && n > 0 ? Math.round(n * 1e4) / 1e4 : undefined);

function shutterText(seconds: number | undefined): string | undefined {
  if (seconds === undefined) return undefined;
  return seconds >= 1 ? `${seconds}s` : `1/${Math.round(1 / seconds)}s`;
}

function parseExifDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(raw.trim());
  if (!m) return undefined;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

function orientationToFlip(orientation: number | undefined): number {
  if (orientation === 3) return 3;
  if (orientation === 6) return 6;
  if (orientation === 8) return 5;
  return 0;
}

interface TiffEntry {
  readonly tag: number;
  readonly type: number;
  readonly count: number;
  readonly rawValue: Uint8Array;
  readonly valueOffset: number;
  readonly inline: boolean;
}

async function readRange(source: BinarySource, offset: number, length: number, signal: AbortSignal): Promise<Uint8Array | undefined> {
  if (offset < 0 || length <= 0 || offset + length > source.size) return undefined;
  if (signal.aborted) throw abortError();
  const bytes = await source.read(offset, length, signal);
  if (signal.aborted) throw abortError();
  return bytes.byteLength >= length ? bytes : undefined;
}

async function readIfd(
  source: BinarySource,
  offset: number,
  little: boolean,
  signal: AbortSignal,
): Promise<Map<number, TiffEntry> | undefined> {
  const countBytes = await readRange(source, offset, 2, signal);
  if (!countBytes) return undefined;
  const count = new DataView(countBytes.buffer, countBytes.byteOffset, 2).getUint16(0, little);
  if (count === 0 || count > MAX_IFD_ENTRIES) return undefined;
  const tableBytes = await readRange(source, offset + 2, count * 12, signal);
  if (!tableBytes) return undefined;
  const view = new DataView(tableBytes.buffer, tableBytes.byteOffset, tableBytes.byteLength);
  const map = new Map<number, TiffEntry>();
  for (let i = 0; i < count; i += 1) {
    const base = i * 12;
    const tag = view.getUint16(base, little);
    const type = view.getUint16(base + 2, little);
    const valueCount = view.getUint32(base + 4, little);
    const unitSize = TYPE_SIZES[type] ?? 0;
    const byteLength = unitSize * valueCount;
    const inline = byteLength <= 4;
    const valueOffset = inline ? offset + 2 + base + 8 : view.getUint32(base + 8, little);
    map.set(tag, {
      tag,
      type,
      count: valueCount,
      rawValue: tableBytes.subarray(base + 8, base + 12),
      valueOffset,
      inline,
    });
  }
  return map;
}

async function readEntryBytes(source: BinarySource, entry: TiffEntry, maxBytes: number, signal: AbortSignal): Promise<Uint8Array | undefined> {
  const unitSize = TYPE_SIZES[entry.type] ?? 0;
  const total = unitSize * entry.count;
  if (total <= 0 || total > maxBytes) return undefined;
  if (entry.inline) return entry.rawValue.subarray(0, total);
  return readRange(source, entry.valueOffset, total, signal);
}

async function readNumbers(source: BinarySource, entry: TiffEntry | undefined, little: boolean, signal: AbortSignal): Promise<number[] | undefined> {
  if (!entry || entry.count === 0 || entry.count > 64) return undefined;
  const bytes = await readEntryBytes(source, entry, 512, signal);
  if (!bytes) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: number[] = [];
  for (let i = 0; i < entry.count; i += 1) {
    if (entry.type === 1 || entry.type === 7) out.push(bytes[i]!);
    else if (entry.type === 3) out.push(view.getUint16(i * 2, little));
    else if (entry.type === 4) out.push(view.getUint32(i * 4, little));
    else if (entry.type === 5) {
      const num = view.getUint32(i * 8, little);
      const den = view.getUint32(i * 8 + 4, little);
      out.push(den ? num / den : 0);
    } else if (entry.type === 9) out.push(view.getInt32(i * 4, little));
    else if (entry.type === 10) {
      const num = view.getInt32(i * 8, little);
      const den = view.getInt32(i * 8 + 4, little);
      out.push(den ? num / den : 0);
    } else return undefined;
  }
  return out;
}

async function readAsciiEntry(source: BinarySource, entry: TiffEntry | undefined, signal: AbortSignal): Promise<string | undefined> {
  if (!entry || entry.type !== 2 || entry.count === 0 || entry.count > MAX_TEXT_BYTES) return undefined;
  const bytes = await readEntryBytes(source, entry, MAX_TEXT_BYTES, signal);
  if (!bytes) return undefined;
  const text = new TextDecoder("latin1").decode(bytes).replace(/\0.*$/, "").trim();
  return text || undefined;
}

/**
 * Extracts camera & capture metadata from TIFF-based RAW formats (DNG, CR2, NEF, ARW, ORF, PEF, RW2...)
 * using only targeted IFD range reads, without reading full sensor image strips or loading LibRaw WASM.
 * Returns `undefined` for non-TIFF RAWs or files lacking core dimensions so callers can fall back to LibRaw.
 */
export async function readTiffRawMetadataFromSource(
  source: BinarySource,
  format: RawFormat,
  signal: AbortSignal,
): Promise<Record<string, JsonValue> | undefined> {
  if (!TIFF_FORMATS.has(format)) return undefined;
  const header = await readRange(source, 0, 8, signal);
  if (!header) return undefined;
  const little = header[0] === 0x49 && header[1] === 0x49;
  if (!little && !(header[0] === 0x4d && header[1] === 0x4d)) return undefined;
  const headerView = new DataView(header.buffer, header.byteOffset, 8);
  const magic = headerView.getUint16(2, little);
  if (magic !== 42 && magic !== 85 && magic !== 0x4f52 && magic !== 0x5352) return undefined;

  const ifd0 = await readIfd(source, headerView.getUint32(4, little), little, signal);
  if (!ifd0) return undefined;

  const subIfdOffsets = (await readNumbers(source, ifd0.get(330), little, signal))?.slice(0, MAX_SUB_IFDS) ?? [];
  const subIfds: Map<number, TiffEntry>[] = [];
  for (const subOffset of subIfdOffsets) {
    const sub = await readIfd(source, subOffset, little, signal);
    if (sub) subIfds.push(sub);
  }

  // Pick full-resolution raw IFD (NewSubfileType === 0) if present in SubIFDs, otherwise IFD0.
  let rawIfd = ifd0;
  let thumbIfd: Map<number, TiffEntry> | undefined;
  for (const sub of subIfds) {
    const subType = (await readNumbers(source, sub.get(254), little, signal))?.[0];
    if (subType === 0) rawIfd = sub;
    else if (subType === 1 && !thumbIfd) thumbIfd = sub;
  }

  const rawWidth = (await readNumbers(source, rawIfd.get(256), little, signal))?.[0];
  const rawHeight = (await readNumbers(source, rawIfd.get(257), little, signal))?.[0];
  if (!rawWidth || !rawHeight || rawWidth <= 0 || rawHeight <= 0) return undefined;

  const activeArea = await readNumbers(source, rawIfd.get(50829), little, signal);
  let width = rawWidth;
  let height = rawHeight;
  if (activeArea && activeArea.length >= 4) {
    const activeW = activeArea[3]! - activeArea[1]!;
    const activeH = activeArea[2]! - activeArea[0]!;
    if (activeW > 0 && activeH > 0) {
      width = activeW;
      height = activeH;
    }
  }

  const orientation = (await readNumbers(source, ifd0.get(274), little, signal))?.[0];
  const flip = orientationToFlip(orientation);
  const turned = flip === 5 || flip === 6;

  const cfaBytes = await readNumbers(source, rawIfd.get(33422) ?? ifd0.get(33422), little, signal);
  let cfaPattern: string | undefined;
  let colors: number | undefined;
  if (cfaBytes && cfaBytes.length >= 4) {
    const letters = cfaBytes.slice(0, 4).map((code) => CFA_LETTERS[code]).filter((c): c is string => Boolean(c));
    if (letters.length === 4) {
      const unique = new Set(letters);
      colors = unique.size;
      // Match LibRaw `cdesc` convention: 3-color RGB Bayer patterns report "RGBG".
      cfaPattern = colors === 3 && unique.has("R") && unique.has("G") && unique.has("B") ? "RGBG" : letters.join("");
    }
  }

  const dngBytes = await readNumbers(source, ifd0.get(50706), little, signal);
  const dngVersion = dngBytes && dngBytes.length >= 4 ? dngBytes.slice(0, 4).join(".") : undefined;

  // ExifIFD
  const exifOffset = (await readNumbers(source, ifd0.get(34665), little, signal))?.[0];
  const exifIfd = exifOffset ? await readIfd(source, exifOffset, little, signal) : undefined;
  const shutter = round4((await readNumbers(source, exifIfd?.get(33434), little, signal))?.[0]);
  const aperture = round4((await readNumbers(source, exifIfd?.get(33437), little, signal))?.[0]);
  const iso = round4((await readNumbers(source, exifIfd?.get(34855), little, signal))?.[0]);
  const focalLength = round4((await readNumbers(source, exifIfd?.get(37386), little, signal))?.[0]);
  const dateOriginal = await readAsciiEntry(source, exifIfd?.get(36867), signal);
  const dateIfd0 = await readAsciiEntry(source, ifd0.get(306), signal);
  const timestamp = parseExifDate(dateOriginal) ?? parseExifDate(dateIfd0);

  // GPSIFD
  const gpsOffset = (await readNumbers(source, ifd0.get(34853), little, signal))?.[0];
  const gpsIfd = gpsOffset ? await readIfd(source, gpsOffset, little, signal) : undefined;
  const hasGps = Boolean(gpsIfd && gpsIfd.has(2) && gpsIfd.has(4));

  // Embedded preview summary (only when explicit JPEG preview IFD/tags exist)
  let embeddedPreview: JsonValue = null;
  if (thumbIfd) {
    const tw = (await readNumbers(source, thumbIfd.get(256), little, signal))?.[0];
    const th = (await readNumbers(source, thumbIfd.get(257), little, signal))?.[0];
    const comp = (await readNumbers(source, thumbIfd.get(259), little, signal))?.[0];
    if (tw && th) {
      embeddedPreview = { width: tw, height: th, format: comp === 6 || comp === 7 ? "jpeg" : "bitmap" };
    }
  }

  let make = await readAsciiEntry(source, ifd0.get(271), signal);
  let model = await readAsciiEntry(source, ifd0.get(272), signal);
  if (!make || !model) {
    const uniqueModel = await readAsciiEntry(source, ifd0.get(50708), signal);
    if (uniqueModel) {
      const space = uniqueModel.indexOf(" ");
      if (!make && space > 0) make = uniqueModel.slice(0, space);
      if (!model) model = space > 0 ? uniqueModel.slice(space + 1).trim() : uniqueModel;
    }
  }

  const entries: Record<string, JsonValue | undefined> = {
    format,
    make,
    model,
    lens: await readAsciiEntry(source, exifIfd?.get(42036), signal),
    lensMake: await readAsciiEntry(source, exifIfd?.get(42035), signal),
    iso,
    shutter: shutterText(shutter),
    exposureSeconds: shutter,
    aperture,
    focalLength,
    timestamp,
    width: turned ? height : width,
    height: turned ? width : height,
    rawWidth,
    rawHeight,
    ...(flip ? { flip } : {}),
    colors,
    cfaPattern,
    dngVersion,
    embeddedPreview,
    software: await readAsciiEntry(source, ifd0.get(305), signal),
    artist: await readAsciiEntry(source, ifd0.get(315), signal),
    description: await readAsciiEntry(source, ifd0.get(270), signal),
    bodySerial: await readAsciiEntry(source, exifIfd?.get(42033), signal),
    gps: hasGps,
  };

  return Object.fromEntries(Object.entries(entries).filter((entry): entry is [string, JsonValue] => entry[1] !== undefined));
}

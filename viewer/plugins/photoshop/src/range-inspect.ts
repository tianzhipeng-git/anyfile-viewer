import { abortError, type BinarySource } from "@anyfile/viewer-protocol";
import { inspectPhotoshopDocument, type PhotoshopLayerSummary } from "./decode";
import { inspectPhotoshopHeader, PHOTOSHOP_HEADER_BYTES, type PhotoshopHeader } from "./format";
import type { PhotoshopDocumentInfo } from "./types";

export type AsyncBinarySource = Pick<BinarySource, "name" | "size" | "read">;

const MAX_AG_PSD_METADATA_BYTES = 32 * 1024 * 1024;
const MAX_LAYER_RECORDS = 10_000;
const MAX_EXTRA_DATA_READ_BYTES = 2 * 1024 * 1024;

const COLOR_MODES: Readonly<Record<number, string>> = {
  0: "Bitmap",
  1: "Grayscale",
  2: "Indexed",
  3: "RGB",
  4: "CMYK",
  7: "Multichannel",
  8: "Duotone",
  9: "Lab",
};

const BLEND_MODES: Readonly<Record<string, string>> = {
  pass: "pass through",
  norm: "normal",
  diss: "dissolve",
  dark: "darken",
  mul: "multiply",
  "mul ": "multiply",
  idiv: "color burn",
  lbrn: "linear burn",
  dkCl: "darker color",
  lite: "lighten",
  scrn: "screen",
  div: "color dodge",
  "div ": "color dodge",
  lddg: "linear dodge",
  lgCl: "lighter color",
  over: "overlay",
  sLit: "soft light",
  hLit: "hard light",
  vLit: "vivid light",
  lLit: "linear light",
  pLit: "pin light",
  hMix: "hard mix",
  diff: "difference",
  smud: "exclusion",
  fsub: "subtract",
  fdiv: "divide",
  hue: "hue",
  "hue ": "hue",
  sat: "saturation",
  "sat ": "saturation",
  colr: "color",
  lum: "luminosity",
  "lum ": "luminosity",
};

const LONG_EXTRA_KEYS = new Set([
  "LMsk", "Lr16", "Lr32", "Layr", "Mt16", "Mt32", "Mtrn", "Alph",
  "FMsk", "lnk2", "FEid", "FXid", "PxSD", "cinf", "lnkE", "extd",
]);

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function readLength(bytes: Uint8Array, offset: number, size: 4 | 8): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (size === 4) return view.getUint32(offset, false);
  const value = view.getBigUint64(offset, false);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("Photoshop section length overflows safe integer.");
  return Number(value);
}

async function readExact(source: AsyncBinarySource, offset: number, length: number, signal: AbortSignal): Promise<Uint8Array> {
  if (signal.aborted) throw abortError();
  if (offset < 0 || length < 0 || offset + length > source.size) {
    throw new Error("Unexpected end of Photoshop document.");
  }
  const bytes = await source.read(offset, length, signal);
  if (signal.aborted) throw abortError();
  if (bytes.byteLength < length) throw new Error("Unexpected end of Photoshop document.");
  return bytes;
}

interface RawLayerRecord {
  readonly name: string;
  readonly visible: boolean;
  readonly opacity: number;
  readonly blendMode?: string;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly sectionType?: number;
}

function parseLayerExtraData(extra: Uint8Array, psb: boolean): { name: string; sectionType?: number } {
  const view = new DataView(extra.buffer, extra.byteOffset, extra.byteLength);
  let pos = 0;
  if (pos + 4 > extra.byteLength) return { name: "(unnamed)" };
  pos += 4 + view.getUint32(pos, false);
  if (pos + 4 > extra.byteLength) return { name: "(unnamed)" };
  pos += 4 + view.getUint32(pos, false);
  if (pos >= extra.byteLength) return { name: "(unnamed)" };

  const nameLen = extra[pos];
  let name = pos + 1 + nameLen <= extra.byteLength
    ? new TextDecoder("latin1").decode(extra.subarray(pos + 1, pos + 1 + nameLen))
    : "(unnamed)";
  pos += Math.ceil((nameLen + 1) / 4) * 4;

  let sectionType: number | undefined;
  while (pos + 12 <= extra.byteLength) {
    const sig = readAscii(extra, pos, 4);
    if (sig !== "8BIM" && sig !== "8B64") break;
    const key = readAscii(extra, pos + 4, 4);
    const lenSize: 4 | 8 = psb && LONG_EXTRA_KEYS.has(key) ? 8 : 4;
    if (pos + 8 + lenSize > extra.byteLength) break;
    const dataLen = readLength(extra, pos + 8, lenSize);
    const dataStart = pos + 8 + lenSize;
    if (dataStart + dataLen > extra.byteLength) break;
    if (key === "luni" && dataLen >= 4) {
      const charCount = view.getUint32(dataStart, false);
      if (4 + charCount * 2 <= dataLen) {
        const chars: number[] = [];
        for (let i = 0; i < charCount; i += 1) chars.push(view.getUint16(dataStart + 4 + i * 2, false));
        const decoded = String.fromCharCode(...chars).replace(/\0+$/, "");
        if (decoded) name = decoded;
      }
    } else if ((key === "lsct" || key === "lsdk") && dataLen >= 4) {
      sectionType = view.getUint32(dataStart, false);
    }
    pos = dataStart + ((dataLen + 1) & ~1);
  }
  return { name: name || "(unnamed)", sectionType };
}

function buildLayerSummaries(records: readonly RawLayerRecord[]): {
  readonly layers: PhotoshopLayerSummary[];
  readonly total: number;
  readonly visible: number;
} {
  // PSD stores layer records bottom-to-top; walk in reverse to emit top-to-bottom with group nesting.
  const layers: PhotoshopLayerSummary[] = [];
  let depth = 0;
  let total = 0;
  let visible = 0;

  for (let i = records.length - 1; i >= 0; i -= 1) {
    const rec = records[i]!;
    if (rec.sectionType === 3) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    const isGroup = rec.sectionType === 1 || rec.sectionType === 2;
    total += 1;
    if (rec.visible) visible += 1;
    layers.push({
      name: rec.name,
      depth,
      visible: rec.visible,
      isGroup,
      opacity: rec.opacity,
      ...(rec.blendMode ? { blendMode: rec.blendMode } : {}),
      ...(!isGroup ? { left: rec.left, top: rec.top, right: rec.right, bottom: rec.bottom } : {}),
    });
    if (isGroup) depth += 1;
  }

  return { layers, total, visible };
}

async function readLargeLayerRecords(
  source: AsyncBinarySource,
  header: PhotoshopHeader,
  layerSectionStart: number,
  layerSectionEnd: number,
  signal: AbortSignal,
): Promise<{ readonly info: PhotoshopDocumentInfo; readonly channels: number; readonly layers: readonly PhotoshopLayerSummary[] }> {
  const psb = header.version === 2;
  const lenSize: 4 | 8 = psb ? 8 : 4;
  let layers: PhotoshopLayerSummary[] = [];
  let total = 0;
  let visible = 0;

  if (layerSectionStart + lenSize <= layerSectionEnd) {
    const infoLenBytes = await readExact(source, layerSectionStart, lenSize, signal);
    const layerInfoLen = readLength(infoLenBytes, 0, lenSize);
    const layerInfoEnd = layerSectionStart + lenSize + layerInfoLen;
    let pos = layerSectionStart + lenSize;

    if (layerInfoLen >= 2 && layerInfoEnd <= layerSectionEnd) {
      const countBytes = await readExact(source, pos, 2, signal);
      const rawCount = new DataView(countBytes.buffer, countBytes.byteOffset, 2).getInt16(0, false);
      const count = Math.abs(rawCount);
      if (count > MAX_LAYER_RECORDS) {
        throw new RangeError(`Photoshop layer count (${count}) exceeds limit.`);
      }
      pos += 2;

      const records: RawLayerRecord[] = [];
      for (let i = 0; i < count && pos < layerInfoEnd; i += 1) {
        const fixed = await readExact(source, pos, 18, signal);
        const fixedView = new DataView(fixed.buffer, fixed.byteOffset, 18);
        const top = fixedView.getInt32(0, false);
        const left = fixedView.getInt32(4, false);
        const bottom = fixedView.getInt32(8, false);
        const right = fixedView.getInt32(12, false);
        const channelCount = fixedView.getUint16(16, false);
        pos += 18 + channelCount * (2 + lenSize);

        const meta = await readExact(source, pos, 16, signal);
        const metaView = new DataView(meta.buffer, meta.byteOffset, 16);
        const sig = readAscii(meta, 0, 4);
        if (sig !== "8BIM") throw new Error("Invalid Photoshop layer record signature.");
        const rawBlend = readAscii(meta, 4, 4);
        const blendMode = BLEND_MODES[rawBlend] ?? BLEND_MODES[rawBlend.trim()];
        const opacity = meta[8]! / 255;
        const hidden = (meta[10]! & 2) !== 0;
        const extraLen = metaView.getUint32(12, false);
        pos += 16;

        let parsed: { name: string; sectionType?: number } = { name: "(unnamed)" };
        if (extraLen > 0) {
          const toRead = Math.min(extraLen, MAX_EXTRA_DATA_READ_BYTES);
          const extra = await readExact(source, pos, toRead, signal);
          parsed = parseLayerExtraData(extra, psb);
        }
        pos += extraLen;

        records.push({
          name: parsed.name,
          visible: !hidden,
          opacity,
          blendMode,
          left,
          top,
          right,
          bottom,
          sectionType: parsed.sectionType,
        });
      }

      const summary = buildLayerSummaries(records);
      layers = summary.layers;
      total = summary.total;
      visible = summary.visible;
    }
  }

  const info: PhotoshopDocumentInfo = {
    width: header.width,
    height: header.height,
    depth: header.depth,
    colorMode: COLOR_MODES[header.colorMode] ?? `Mode ${header.colorMode}`,
    layerCount: total,
    visibleLayerCount: visible,
  };
  return { info, channels: header.channels, layers };
}

export interface PhotoshopRangeInspection {
  readonly header: PhotoshopHeader;
  readonly info: PhotoshopDocumentInfo;
  readonly channels: number;
  readonly layers: readonly PhotoshopLayerSummary[];
  readonly colorModeOffset: number;
  readonly colorModeLength: number;
  readonly compositeOffset: number;
  readonly hasGlobalAlpha: boolean;
}

async function readGlobalAlphaFlag(
  source: AsyncBinarySource,
  layerSectionStart: number,
  layerSectionEnd: number,
  lenSize: 4 | 8,
  signal: AbortSignal,
): Promise<boolean> {
  if (layerSectionStart + lenSize + 2 > layerSectionEnd) return false;
  const infoLenBytes = await readExact(source, layerSectionStart, lenSize, signal);
  const layerInfoLen = readLength(infoLenBytes, 0, lenSize);
  if (layerInfoLen < 2 || layerSectionStart + lenSize + layerInfoLen > layerSectionEnd) return false;
  const countBytes = await readExact(source, layerSectionStart + lenSize, 2, signal);
  return new DataView(countBytes.buffer, countBytes.byteOffset, 2).getInt16(0, false) < 0;
}

/**
 * Inspects PSD/PSB header and layer tree via range reads, skipping Section 5 (composite image data)
 * completely and skipping layer channel pixel data when the layer section exceeds 32 MiB.
 */
export async function inspectPhotoshopFromSource(
  source: AsyncBinarySource,
  signal: AbortSignal,
): Promise<PhotoshopRangeInspection> {
  if (signal.aborted) throw abortError();
  const headerBytes = await source.read(0, PHOTOSHOP_HEADER_BYTES, signal);
  if (signal.aborted) throw abortError();
  const header = inspectPhotoshopHeader(headerBytes);
  if (!header) throw new Error("Not a valid Photoshop PSD/PSB document.");

  const lenSize: 4 | 8 = header.version === 2 ? 8 : 4;
  let pos = PHOTOSHOP_HEADER_BYTES;

  const colorLen = readLength(await readExact(source, pos, 4, signal), 0, 4);
  const colorModeOffset = pos + 4;
  pos = colorModeOffset + colorLen;
  const resLen = readLength(await readExact(source, pos, 4, signal), 0, 4);
  pos += 4 + resLen;
  const layerMaskLen = readLength(await readExact(source, pos, lenSize, signal), 0, lenSize);
  const layerSectionStart = pos + lenSize;
  const layerSectionEnd = layerSectionStart + layerMaskLen;
  if (layerSectionEnd > source.size) throw new Error("Truncated Photoshop layer and mask section.");

  if (layerMaskLen === 0) {
    return {
      header,
      info: {
        width: header.width,
        height: header.height,
        depth: header.depth,
        colorMode: COLOR_MODES[header.colorMode] ?? `Mode ${header.colorMode}`,
        layerCount: 0,
        visibleLayerCount: 0,
      },
      channels: header.channels,
      layers: [],
      colorModeOffset,
      colorModeLength: colorLen,
      compositeOffset: layerSectionEnd,
      hasGlobalAlpha: false,
    };
  }

  const hasGlobalAlpha = await readGlobalAlphaFlag(source, layerSectionStart, layerSectionEnd, lenSize, signal);

  if (layerSectionEnd <= MAX_AG_PSD_METADATA_BYTES) {
    const prefix = await readExact(source, 0, layerSectionEnd, signal);
    const doc = inspectPhotoshopDocument(prefix);
    return {
      header,
      ...doc,
      colorModeOffset,
      colorModeLength: colorLen,
      compositeOffset: layerSectionEnd,
      hasGlobalAlpha,
    };
  }

  const doc = await readLargeLayerRecords(source, header, layerSectionStart, layerSectionEnd, signal);
  return {
    header,
    ...doc,
    colorModeOffset,
    colorModeLength: colorLen,
    compositeOffset: layerSectionEnd,
    hasGlobalAlpha,
  };
}

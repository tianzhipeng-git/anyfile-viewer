import { abortError } from "@anyfile/viewer-protocol";
import type { AsyncBinarySource, PhotoshopRangeInspection } from "./range-inspect";
import type { PhotoshopDocumentInfo } from "./types";

export const FULL_PREVIEW_MAX_PIXELS = 64 * 1024 * 1024;
export const FULL_PREVIEW_MAX_EDGE = 16_384;
export const DOWNSCALED_PREVIEW_MAX_PIXELS = 16 * 1024 * 1024;
export const DOWNSCALED_PREVIEW_MAX_EDGE = 8_192;

const MAX_RLE_TABLE_BYTES = 16 * 1024 * 1024;
const MAX_SCANLINE_BYTES = 16 * 1024 * 1024;
const READ_BATCH_MAX_BYTES = 4 * 1024 * 1024;
const READ_BATCH_MAX_GAP_BYTES = 64 * 1024;

export interface CompositeDecodeOptions {
  readonly maxDimension?: number;
  readonly maxPixels?: number;
  readonly downscaledMaxDimension?: number;
  readonly downscaledMaxPixels?: number;
}

export interface DecodedComposite {
  readonly info: PhotoshopDocumentInfo;
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
  readonly width: number;
  readonly height: number;
}

interface ScanlineRead {
  readonly outY: number;
  readonly offset: number;
  readonly length: number;
}

async function readExact(source: AsyncBinarySource, offset: number, length: number, signal: AbortSignal): Promise<Uint8Array> {
  if (signal.aborted) throw abortError();
  if (offset < 0 || length < 0 || offset + length > source.size) {
    throw new Error("Unexpected end of Photoshop composite image data.");
  }
  const bytes = await source.read(offset, length, signal);
  if (signal.aborted) throw abortError();
  if (bytes.byteLength < length) throw new Error("Unexpected end of Photoshop composite image data.");
  return bytes;
}

function linearToSrgbByte(value: number): number {
  const linear = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const srgb = linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
  return Math.round(srgb * 255);
}

export function computeCompositePreviewDimensions(
  width: number,
  height: number,
  options: CompositeDecodeOptions = {},
): { readonly width: number; readonly height: number; readonly downscaled: boolean } {
  const maxDim = options.maxDimension ?? FULL_PREVIEW_MAX_EDGE;
  const maxPixels = options.maxPixels ?? FULL_PREVIEW_MAX_PIXELS;
  const pixels = width * height;
  if (width <= maxDim && height <= maxDim && Number.isSafeInteger(pixels) && pixels <= maxPixels) {
    return { width, height, downscaled: false };
  }
  const targetDim = options.downscaledMaxDimension ?? options.maxDimension ?? DOWNSCALED_PREVIEW_MAX_EDGE;
  const targetPixels = options.downscaledMaxPixels ?? (
    options.maxDimension ? Math.min(maxPixels, targetDim * targetDim) : DOWNSCALED_PREVIEW_MAX_PIXELS
  );
  const scale = Math.min(1, targetDim / Math.max(width, height), Math.sqrt(targetPixels / pixels));
  let outWidth = Math.max(1, Math.min(width, Math.round(width * scale)));
  let outHeight = Math.max(1, Math.min(height, Math.round(height * scale)));
  if (outWidth > targetDim || outHeight > targetDim || outWidth * outHeight > targetPixels) {
    outWidth = Math.max(1, Math.min(width, Math.floor(width * scale)));
    outHeight = Math.max(1, Math.min(height, Math.floor(height * scale)));
  }
  return { width: outWidth, height: outHeight, downscaled: outWidth !== width || outHeight !== height };
}

function decodePackBits(src: Uint8Array, dst: Uint8Array): void {
  dst.fill(0);
  let si = 0;
  let di = 0;
  const srcLen = src.byteLength;
  const dstLen = dst.byteLength;
  while (si < srcLen && di < dstLen) {
    const header = src[si++]!;
    if (header > 128) {
      if (si >= srcLen) break;
      const value = src[si++]!;
      const count = 257 - header;
      const end = Math.min(dstLen, di + count);
      dst.fill(value, di, end);
      di = end;
    } else if (header < 128) {
      const count = Math.min(header + 1, srcLen - si, dstLen - di);
      dst.set(src.subarray(si, si + count), di);
      si += count;
      di += count;
    }
  }
}

function sampleRowByte(row: Uint8Array, view: DataView | undefined, sx: number, depth: 1 | 8 | 16 | 32): number {
  if (depth === 8) return row[sx] ?? 0;
  if (depth === 16) return row[sx * 2] ?? 0;
  if (depth === 32) return linearToSrgbByte(view!.getFloat32(sx * 4, false));
  const byte = row[sx >>> 3] ?? 0;
  return (byte & (0x80 >>> (sx & 7))) !== 0 ? 0 : 255;
}

function applyChannelRow(
  rgba: Uint8ClampedArray,
  row: Uint8Array,
  outY: number,
  outWidth: number,
  srcX: Uint32Array,
  channelIndex: number,
  colorMode: number,
  depth: 1 | 8 | 16 | 32,
  palette: Uint8Array | undefined,
  reverseCmykAlpha: boolean,
): void {
  const view = depth === 32 ? new DataView(row.buffer, row.byteOffset, row.byteLength) : undefined;
  let dst = outY * outWidth * 4;

  if (colorMode === 0) {
    for (let ox = 0; ox < outWidth; ox += 1, dst += 4) {
      const v = sampleRowByte(row, undefined, srcX[ox]!, 1);
      rgba[dst] = v;
      rgba[dst + 1] = v;
      rgba[dst + 2] = v;
      rgba[dst + 3] = 255;
    }
    return;
  }

  if (colorMode === 2 && palette) {
    for (let ox = 0; ox < outWidth; ox += 1, dst += 4) {
      const idx = row[srcX[ox]!] ?? 0;
      rgba[dst] = palette[idx] ?? 0;
      rgba[dst + 1] = palette[256 + idx] ?? 0;
      rgba[dst + 2] = palette[512 + idx] ?? 0;
      rgba[dst + 3] = 255;
    }
    return;
  }

  if (colorMode === 1) {
    if (channelIndex === 0) {
      for (let ox = 0; ox < outWidth; ox += 1, dst += 4) {
        const v = sampleRowByte(row, view, srcX[ox]!, depth);
        rgba[dst] = v;
        rgba[dst + 1] = v;
        rgba[dst + 2] = v;
        rgba[dst + 3] = 255;
      }
    } else if (channelIndex === 1) {
      for (let ox = 0; ox < outWidth; ox += 1, dst += 4) {
        rgba[dst + 3] = sampleRowByte(row, view, srcX[ox]!, depth);
      }
    }
    return;
  }

  if (colorMode === 3) {
    if (channelIndex === 0) {
      for (let ox = 0; ox < outWidth; ox += 1, dst += 4) {
        rgba[dst] = sampleRowByte(row, view, srcX[ox]!, depth);
        rgba[dst + 3] = 255;
      }
    } else if (channelIndex <= 3) {
      for (let ox = 0; ox < outWidth; ox += 1, dst += 4) {
        rgba[dst + channelIndex] = sampleRowByte(row, view, srcX[ox]!, depth);
      }
    }
    return;
  }

  // CMYK (mode 4): channels 0..2 store C/M/Y temporarily in RGB slots; channel 3 multiplies by K.
  if (channelIndex < 3) {
    for (let ox = 0; ox < outWidth; ox += 1, dst += 4) {
      rgba[dst + channelIndex] = sampleRowByte(row, view, srcX[ox]!, depth);
      if (channelIndex === 0) rgba[dst + 3] = 255;
    }
  } else if (channelIndex === 3) {
    for (let ox = 0; ox < outWidth; ox += 1, dst += 4) {
      const k = sampleRowByte(row, view, srcX[ox]!, depth);
      rgba[dst] = ((rgba[dst]! * k) / 255) | 0;
      rgba[dst + 1] = ((rgba[dst + 1]! * k) / 255) | 0;
      rgba[dst + 2] = ((rgba[dst + 2]! * k) / 255) | 0;
    }
  } else if (channelIndex === 4) {
    for (let ox = 0; ox < outWidth; ox += 1, dst += 4) {
      const a = sampleRowByte(row, view, srcX[ox]!, depth);
      rgba[dst + 3] = reverseCmykAlpha ? 255 - a : a;
    }
  }
}

function removeWhiteMatte(rgba: Uint8ClampedArray): void {
  for (let i = 0; i < rgba.length; i += 4) {
    const pa = rgba[i + 3]!;
    if (pa !== 0 && pa !== 255) {
      const ra = 255 / pa;
      const invA = 255 * (1 - ra);
      rgba[i] = rgba[i]! * ra + invA;
      rgba[i + 1] = rgba[i + 1]! * ra + invA;
      rgba[i + 2] = rgba[i + 2]! * ra + invA;
    }
  }
}

function resolveNeededChannels(colorMode: number, depth: number, channels: number, hasGlobalAlpha: boolean): number {
  switch (colorMode) {
    case 0:
      if (depth !== 1) throw new Error(`Invalid bit depth (${depth}) for Photoshop Bitmap mode.`);
      return 1;
    case 1:
      if (depth !== 8 && depth !== 16 && depth !== 32) throw new Error(`Unsupported Grayscale bit depth: ${depth}.`);
      return hasGlobalAlpha && channels >= 2 ? 2 : 1;
    case 2:
      if (depth !== 8 || channels !== 1) throw new Error("Unsupported Indexed Photoshop composite layout.");
      return 1;
    case 3:
      if (depth !== 8 && depth !== 16 && depth !== 32) throw new Error(`Unsupported RGB bit depth: ${depth}.`);
      if (channels < 3) throw new Error("RGB Photoshop document has fewer than 3 channels.");
      return channels >= 4 ? 4 : 3;
    case 4:
      if (depth !== 8 && depth !== 16) throw new Error(`Unsupported CMYK bit depth: ${depth}.`);
      if (channels < 4) throw new Error("CMYK Photoshop document has fewer than 4 channels.");
      return hasGlobalAlpha && channels >= 5 ? 5 : 4;
    default:
      throw new Error(`Unsupported Photoshop color mode: ${colorMode}.`);
  }
}

async function readRleChannelPlans(
  source: AsyncBinarySource,
  tableStart: number,
  totalChannels: number,
  neededChannels: number,
  height: number,
  psb: boolean,
  srcY: Uint32Array,
  signal: AbortSignal,
): Promise<ScanlineRead[][]> {
  const entrySize = psb ? 4 : 2;
  const fullTableBytes = totalChannels * height * entrySize;
  const neededTableBytes = neededChannels * height * entrySize;
  if (!Number.isSafeInteger(fullTableBytes) || neededTableBytes > MAX_RLE_TABLE_BYTES) {
    throw new RangeError("Photoshop RLE scanline table exceeds memory budget.");
  }
  const dataStart = tableStart + fullTableBytes;
  if (dataStart > source.size) throw new Error("Truncated Photoshop RLE scanline table.");

  const tableBytes = await readExact(source, tableStart, neededTableBytes, signal);
  const view = new DataView(tableBytes.buffer, tableBytes.byteOffset, tableBytes.byteLength);
  const plans: ScanlineRead[][] = [];
  let cursor = dataStart;

  for (let c = 0; c < neededChannels; c += 1) {
    const channelStartRow = c * height;
    const channelPlan: ScanlineRead[] = [];
    let nextOutY = 0;
    for (let y = 0; y < height; y += 1) {
      const idx = (channelStartRow + y) * entrySize;
      const rowLen = psb ? view.getUint32(idx, false) : view.getUint16(idx, false);
      if (rowLen > MAX_SCANLINE_BYTES) {
        throw new RangeError("Photoshop RLE scanline exceeds safe decode budget.");
      }
      while (nextOutY < srcY.length && srcY[nextOutY] === y) {
        channelPlan.push({ outY: nextOutY, offset: cursor, length: rowLen });
        nextOutY += 1;
      }
      cursor += rowLen;
    }
    if (cursor > source.size) throw new Error("Truncated Photoshop RLE composite data.");
    plans.push(channelPlan);
  }
  return plans;
}

export async function decodePhotoshopCompositeFromSource(
  source: AsyncBinarySource,
  inspection: PhotoshopRangeInspection,
  signal: AbortSignal,
  options: CompositeDecodeOptions = {},
): Promise<DecodedComposite> {
  if (signal.aborted) throw abortError();
  const { header, info, colorModeOffset, colorModeLength, compositeOffset, hasGlobalAlpha } = inspection;
  if (compositeOffset + 2 > source.size) {
    throw new Error("Photoshop composite preview is missing.");
  }

  const neededChannels = resolveNeededChannels(header.colorMode, header.depth, header.channels, hasGlobalAlpha);
  const preview = computeCompositePreviewDimensions(header.width, header.height, options);
  const rowBytes = header.depth === 1 ? Math.ceil(header.width / 8) : header.width * (header.depth / 8);
  if (!Number.isSafeInteger(rowBytes) || rowBytes > MAX_SCANLINE_BYTES) {
    throw new RangeError("Photoshop scanline exceeds safe decode budget.");
  }

  let palette: Uint8Array | undefined;
  if (header.colorMode === 2) {
    if (colorModeLength !== 768) throw new Error("Invalid Photoshop indexed color palette.");
    palette = await readExact(source, colorModeOffset, 768, signal);
  }

  const compBytes = await readExact(source, compositeOffset, 2, signal);
  const compression = new DataView(compBytes.buffer, compBytes.byteOffset, 2).getUint16(0, false);
  if (compression !== 0 && compression !== 1) {
    throw new Error(`Unsupported Photoshop composite compression: ${compression}.`);
  }

  const srcX = new Uint32Array(preview.width);
  for (let ox = 0; ox < preview.width; ox += 1) {
    srcX[ox] = preview.width === header.width ? ox : Math.min(header.width - 1, Math.floor(((ox + 0.5) * header.width) / preview.width));
  }
  const srcY = new Uint32Array(preview.height);
  for (let oy = 0; oy < preview.height; oy += 1) {
    srcY[oy] = preview.height === header.height ? oy : Math.min(header.height - 1, Math.floor(((oy + 0.5) * header.height) / preview.height));
  }

  let plans: ScanlineRead[][];
  if (compression === 0) {
    const dataStart = compositeOffset + 2;
    const expectedEnd = dataStart + neededChannels * header.height * rowBytes;
    if (!Number.isSafeInteger(expectedEnd) || expectedEnd > source.size) {
      throw new Error("Truncated Photoshop raw composite image data.");
    }
    plans = [];
    for (let c = 0; c < neededChannels; c += 1) {
      const channelOffset = dataStart + c * header.height * rowBytes;
      const channelPlan: ScanlineRead[] = [];
      for (let oy = 0; oy < preview.height; oy += 1) {
        channelPlan.push({ outY: oy, offset: channelOffset + srcY[oy]! * rowBytes, length: rowBytes });
      }
      plans.push(channelPlan);
    }
  } else {
    plans = await readRleChannelPlans(
      source,
      compositeOffset + 2,
      header.channels,
      neededChannels,
      header.height,
      header.version === 2,
      srcY,
      signal,
    );
  }

  const rgba = new Uint8ClampedArray(preview.width * preview.height * 4);
  const rowBuf = compression === 1 ? new Uint8Array(rowBytes) : undefined;
  const reverseCmykAlpha = header.colorMode === 4 && hasGlobalAlpha;

  for (let c = 0; c < neededChannels; c += 1) {
    const channelPlan = plans[c]!;
    let idx = 0;
    while (idx < channelPlan.length) {
      if (signal.aborted) throw abortError();
      const batchStart = channelPlan[idx]!.offset;
      let batchEnd = batchStart + channelPlan[idx]!.length;
      let endIdx = idx + 1;
      while (endIdx < channelPlan.length) {
        const next = channelPlan[endIdx]!;
        const gap = next.offset - batchEnd;
        const candidateEnd = Math.max(batchEnd, next.offset + next.length);
        if (gap > READ_BATCH_MAX_GAP_BYTES || candidateEnd - batchStart > READ_BATCH_MAX_BYTES) break;
        batchEnd = candidateEnd;
        endIdx += 1;
      }

      const batchBytes = await readExact(source, batchStart, batchEnd - batchStart, signal);
      for (let i = idx; i < endIdx; i += 1) {
        const item = channelPlan[i]!;
        const slice = batchBytes.subarray(item.offset - batchStart, item.offset - batchStart + item.length);
        let row: Uint8Array;
        if (rowBuf) {
          decodePackBits(slice, rowBuf);
          row = rowBuf;
        } else {
          row = slice;
        }
        applyChannelRow(
          rgba,
          row,
          item.outY,
          preview.width,
          srcX,
          c,
          header.colorMode,
          header.depth,
          palette,
          reverseCmykAlpha,
        );
      }
      idx = endIdx;
    }
  }

  if (hasGlobalAlpha && header.depth === 8 && (header.colorMode === 3 || header.colorMode === 1)) {
    removeWhiteMatte(rgba);
  }

  const resultInfo: PhotoshopDocumentInfo = preview.downscaled
    ? { ...info, previewWidth: preview.width, previewHeight: preview.height }
    : info;

  return { info: resultInfo, rgba, width: preview.width, height: preview.height };
}

import { abortError } from "@anyfile/viewer-protocol";

import { invalidFits } from "./fits";
import type { FitsDocument, FitsHdu, FitsRenderedImage } from "./model";

/** Byte width per pixel for each FITS BITPIX value. */
export const BITPIX_BYTES: Record<number, number> = { 8: 1, 16: 2, 32: 4, 64: 8, "-32": 4, "-64": 8 };

export function pixelValue(bytes: Uint8Array, view: DataView, index: number, bitpix: number): number {
  switch (bitpix) {
    case 8: return bytes[index];
    case 16: return view.getInt16(index * 2, false);
    case 32: return view.getInt32(index * 4, false);
    case 64: return Number(view.getBigInt64(index * 8, false));
    case -32: return view.getFloat32(index * 4, false);
    case -64: return view.getFloat64(index * 8, false);
    default: throw invalidFits(`Unsupported BITPIX ${bitpix}.`);
  }
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** Grey-scale auto-stretch to RGBA8; the map is a linear min–max stretch with NaN rendered black. */
export function stretchToRgba(values: Float32Array, min: number, max: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(values.length * 4);
  const span = max - min;
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    const normalized = span > 0 ? clamp01((value - min) / span) : 0.5;
    const level = Number.isFinite(value) ? Math.round(normalized * 255) : 0;
    out[index * 4] = level;
    out[index * 4 + 1] = level;
    out[index * 4 + 2] = level;
    out[index * 4 + 3] = 255;
  }
  return out;
}

/** Decodes an image HDU's pixel data into a displayable RGBA8 raster with value statistics. */
export async function decodeFitsImage(
  file: Blob,
  signal: AbortSignal,
  hdu: FitsHdu,
): Promise<FitsRenderedImage> {
  const info = hdu.image;
  if (!info) throw invalidFits("This HDU has no image data.");
  if (signal.aborted) throw abortError();
  const width = info.width;
  const height = info.height;
  const pixelCount = width * height;
  if (width <= 0 || height <= 0 || pixelCount === 0) throw invalidFits("The image has no pixels.");
  const bytesPerValue = BITPIX_BYTES[info.bitpix];
  if (!bytesPerValue) throw invalidFits(`Unsupported BITPIX ${info.bitpix}.`);

  // Only the leading pixel budget is read: cap the decoded pixel window to keep memory bounded.
  const shownPixels = Math.min(pixelCount, info.pixelCount);
  const shownRows = Math.max(1, Math.floor(shownPixels / width));
  const sliceBytes = shownRows * width * bytesPerValue;
  const dataStart = hdu.summary.dataOffset;
  if (dataStart + sliceBytes > file.size) throw invalidFits("FITS image data is truncated.");
  const buffer = await file.slice(dataStart, dataStart + sliceBytes).arrayBuffer();
  if (signal.aborted) throw abortError();
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  const values = new Float32Array(shownRows * width);
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let finite = 0;
  const { bscale, bzero } = info;
  for (let index = 0; index < values.length; index += 1) {
    const raw = pixelValue(bytes, view, index, info.bitpix);
    const value = Number.isFinite(raw) ? raw * bscale + bzero : raw;
    values[index] = value;
    if (Number.isFinite(value)) {
      if (value < min) min = value;
      if (value > max) max = value;
      sum += value;
      finite += 1;
    }
  }
  if (finite === 0) { min = 0; max = 0; }
  return {
    width,
    height: shownRows,
    data: stretchToRgba(values, min, max),
    min, max,
    mean: finite > 0 ? sum / finite : Number.NaN,
    bitpix: info.bitpix,
    truncated: shownRows < height,
  };
}

/** First image-bearing HDU index (or undefined). */
export function firstImageHdu(document: FitsDocument): FitsHdu | undefined {
  return document.hdus.find((hdu) => hdu.image !== undefined);
}

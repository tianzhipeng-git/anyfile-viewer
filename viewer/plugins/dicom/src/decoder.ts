import { ViewerError } from "@anyfile/viewer-protocol";
import { indexEncapsulatedFrames, readEncapsulatedFrame, type RangeReader } from "./encapsulated";
import { inspectDicom, type DicomSource } from "./header";
import { decodeJpegBaseline } from "./jpeg-baseline";
import { decodeJpegLossless } from "./jpeg-lossless";
import { decodeRleFrame } from "./rle";
import { MAX_HEADER_BYTES, type RenderedFrame, type WindowSettings } from "./types";

export { inspectDicom, type DicomSource } from "./header";
const invalid = () => new ViewerError("invalid-file", "Invalid DICOM data.");

function fileRangeReader(file: File): RangeReader {
  return async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
}

export async function openDicom(file: File): Promise<DicomSource> {
  const bytes = new Uint8Array(await file.slice(0, MAX_HEADER_BYTES).arrayBuffer());
  const source = inspectDicom(bytes, file.size);
  if (!source.info.reason && source.compression !== "none") {
    source.encapsulated = await indexEncapsulatedFrames(
      fileRangeReader(file),
      file.size,
      source.offset,
      source.info.frames,
      source.compression !== "rle",
    );
  }
  return source;
}

export function windowPixel(value: number, window: WindowSettings, voi: string) {
  const { center, width } = window;
  if (voi === "SIGMOID") return 255 / (1 + Math.exp(-4 * (value - center) / width));
  if (voi === "LINEAR_EXACT") return Math.max(0, Math.min(255, ((value - center) / width + 0.5) * 255));
  if (width === 1) return value <= center - 0.5 ? 0 : 255;
  return Math.max(0, Math.min(255, ((value - (center - 0.5)) / (width - 1) + 0.5) * 255));
}

function decodeCompressedFrame(source: DicomSource, compressed: Uint8Array): Uint8Array {
  const { info, samples, compression } = source;
  if (compression === "rle") {
    return decodeRleFrame(compressed, info.width, info.height, samples, info.bits);
  }
  if (compression === "jpeg-lossless") {
    return decodeJpegLossless(compressed, info.width, info.height, samples, info.bits);
  }
  if (compression === "jpeg-baseline") {
    return decodeJpegBaseline(compressed, info.width, info.height, samples, info.photometric);
  }
  return compressed;
}

export function renderFrame(
  source: DicomSource,
  bytes: Uint8Array,
  requested?: WindowSettings,
  options?: { decoded?: boolean },
): RenderedFrame {
  const { info } = source;
  if (info.reason || bytes.length !== source.frameBytes) throw invalid();
  const decoded = options?.decoded === true;
  const pixels = info.width * info.height;
  const rgba = new Uint8ClampedArray(pixels * 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = decoded ? true : info.syntax !== "1.2.840.10008.1.2.2";
  const planar = decoded ? false : source.planar;
  const shift = decoded && source.compression === "jpeg-lossless" ? 0 : source.highBit + 1 - source.stored;
  const modulus = 2 ** source.stored;
  const sample = (i: number) => {
    const raw = info.bits === 8 ? bytes[i] : view.getUint16(i * 2, little);
    const masked = (raw >>> shift) & (modulus - 1);
    return source.signed && masked >= modulus / 2 ? masked - modulus : masked;
  };
  const isColor = info.photometric === "RGB" || info.photometric === "YBR_FULL" || info.photometric === "YBR_FULL_422";
  const convertYbr = info.photometric === "YBR_FULL" && !(decoded && source.compression === "jpeg-baseline");
  const isPadding = (v: number) => source.padding && v >= source.padding[0] && v <= source.padding[1];
  let window = requested ?? source.window;
  if (!window && !isColor) {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < pixels; i++) {
      const raw = sample(i);
      if (isPadding(raw)) continue;
      const v = raw * source.slope + source.intercept;
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    window = Number.isFinite(min) ? { center: (min + max + 1) / 2, width: Math.max(1, max - min + 1) } : { center: 0, width: 1 };
  }
  window ??= { center: 128, width: 256 };
  if (!Number.isFinite(window.center) || !Number.isFinite(window.width) || window.width < 1) throw invalid();
  for (let i = 0; i < pixels; i++) {
    if (isColor) {
      const c0 = bytes[planar ? i : i * 3];
      const c1 = bytes[planar ? pixels + i : i * 3 + 1];
      const c2 = bytes[planar ? pixels * 2 + i : i * 3 + 2];
      if (convertYbr) {
        const cb = c1 - 128;
        const cr = c2 - 128;
        rgba[i * 4] = c0 + 1.402 * cr;
        rgba[i * 4 + 1] = c0 - 0.344136 * cb - 0.714136 * cr;
        rgba[i * 4 + 2] = c0 + 1.772 * cb;
      } else {
        rgba[i * 4] = c0;
        rgba[i * 4 + 1] = c1;
        rgba[i * 4 + 2] = c2;
      }
    } else {
      const raw = sample(i);
      let gray = windowPixel(raw * source.slope + source.intercept, window, requested || source.window ? source.voi : "LINEAR");
      if (info.photometric === "MONOCHROME1") gray = 255 - gray;
      if (isPadding(raw)) gray = 0;
      rgba.fill(gray, i * 4, i * 4 + 3);
    }
    rgba[i * 4 + 3] = 255;
  }
  return { rgba, window };
}

export async function readFrameFromReader(
  reader: RangeReader,
  source: DicomSource,
  frame: number,
  window?: WindowSettings,
): Promise<RenderedFrame> {
  if (!Number.isInteger(frame) || frame < 0 || frame >= source.info.frames || source.info.reason) throw invalid();
  if (source.compression === "none") {
    const offset = source.offset + frame * source.frameBytes;
    const bytes = await reader(offset, source.frameBytes);
    return renderFrame(source, bytes, window);
  }
  if (!source.encapsulated) throw invalid();
  const compressed = await readEncapsulatedFrame(reader, source.encapsulated, frame);
  const decoded = decodeCompressedFrame(source, compressed);
  return renderFrame(source, decoded, window, { decoded: true });
}

export async function readFrame(file: File, source: DicomSource, frame: number, window?: WindowSettings) {
  return readFrameFromReader(fileRangeReader(file), source, frame, window);
}

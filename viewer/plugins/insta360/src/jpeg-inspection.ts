import { insta360DeviceName } from "./insv-metadata";

export type Insta360PhotoLayout = "dual-fisheye" | "equirectangular";

export interface Insta360PhotoInspection {
  readonly kind: "photo";
  readonly layout: Insta360PhotoLayout;
  /** Short model name such as `X3` or `ONE X2`. */
  readonly device: string;
  readonly width: number;
  readonly height: number;
  readonly make: string;
  readonly model: string;
}

const MIN_LENS_PIXELS = 512;
/** Bitmap/texture edge limit; 8192 stays within common WebGL texture limits. */
const MAX_LENS_PIXELS = 8192;
const XMP_HEADER = "http://ns.adobe.com/xap/1.0/";
const GENERIC_INSTA360_MODEL = "[Insta360 Camera]";

const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function readAscii(bytes: Uint8Array, start: number, length: number) {
  const end = Math.min(bytes.length, start + length);
  let result = "";
  for (let offset = start; offset < end && bytes[offset] !== 0; offset += 1) {
    result += String.fromCharCode(bytes[offset]);
  }
  return result.trim();
}

function inspectExif(bytes: Uint8Array, start: number, end: number) {
  if (end - start < 14 || readAscii(bytes, start, 6) !== "Exif") return undefined;
  const tiff = start + 6;
  const order = readAscii(bytes, tiff, 2);
  const littleEndian = order === "II";
  if (!littleEndian && order !== "MM") return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => offset + 2 <= end ? view.getUint16(offset, littleEndian) : undefined;
  const u32 = (offset: number) => offset + 4 <= end ? view.getUint32(offset, littleEndian) : undefined;
  if (u16(tiff + 2) !== 42) return undefined;
  const ifdOffset = u32(tiff + 4);
  if (ifdOffset === undefined) return undefined;
  const ifd = tiff + ifdOffset;
  const count = u16(ifd);
  if (count === undefined || count > 512 || ifd + 2 + count * 12 > end) return undefined;

  let make: string | undefined;
  let model: string | undefined;
  for (let index = 0; index < count; index += 1) {
    const entry = ifd + 2 + index * 12;
    const tag = u16(entry);
    const type = u16(entry + 2);
    const valueCount = u32(entry + 4);
    if ((tag !== 0x010f && tag !== 0x0110) || type !== 2 || valueCount === undefined || valueCount < 1 || valueCount > 256) continue;
    const valueOffset = valueCount <= 4 ? entry + 8 : tiff + (u32(entry + 8) ?? Number.MAX_SAFE_INTEGER);
    if (valueOffset < tiff || valueOffset + valueCount > end) continue;
    const value = readAscii(bytes, valueOffset, valueCount);
    if (tag === 0x010f) make = value;
    else model = value;
  }
  return { make, model };
}

function readXmp(bytes: Uint8Array, start: number, end: number) {
  const headerEnd = start + XMP_HEADER.length;
  if (headerEnd >= end || bytes[headerEnd] !== 0) return undefined;
  if (new TextDecoder("latin1").decode(bytes.subarray(start, headerEnd)) !== XMP_HEADER) return undefined;
  return new TextDecoder("latin1").decode(bytes.subarray(headerEnd + 1, end));
}

function xmpValue(xmp: string | undefined, tag: string) {
  if (!xmp) return undefined;
  const element = new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xmp);
  if (element) return element[1].trim();
  const attribute = new RegExp(`${tag}\\s*=\\s*["']([^"']*)["']`).exec(xmp);
  return attribute?.[1].trim();
}

function fullPanoramaMatches(xmp: string | undefined, width: number, height: number) {
  for (const [tag, expected] of [
    ["GPano:FullPanoWidthPixels", width],
    ["GPano:FullPanoHeightPixels", height],
    ["GPano:CroppedAreaImageWidthPixels", width],
    ["GPano:CroppedAreaImageHeightPixels", height],
  ] as const) {
    const raw = xmpValue(xmp, tag);
    if (raw === undefined || raw === "") continue;
    const value = Number(raw);
    if (!Number.isInteger(value) || value !== expected) return false;
  }
  return true;
}

export function inspectInsta360Photo(bytes: Uint8Array): Insta360PhotoInspection | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let offset = 2;
  let width: number | undefined;
  let height: number | undefined;
  let make: string | undefined;
  let model: string | undefined;
  let xmp: string | undefined;

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return undefined;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
    if (offset + 2 > bytes.length) return undefined;
    const length = bytes[offset] * 256 + bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) return undefined;
    const payloadStart = offset + 2;
    const segmentEnd = offset + length;
    if (SOF_MARKERS.has(marker) && payloadStart + 5 <= segmentEnd) {
      height = bytes[payloadStart + 1] * 256 + bytes[payloadStart + 2];
      width = bytes[payloadStart + 3] * 256 + bytes[payloadStart + 4];
    } else if (marker === 0xe1) {
      const exif = inspectExif(bytes, payloadStart, segmentEnd);
      make ??= exif?.make;
      model ??= exif?.model;
      xmp ??= readXmp(bytes, payloadStart, segmentEnd);
    }
    offset = segmentEnd;
  }

  make ??= xmpValue(xmp, "tiff:Make");
  model ??= xmpValue(xmp, "tiff:Model");
  const device = insta360DeviceName(model);
  if (!width || !height || width !== height * 2 || height < MIN_LENS_PIXELS || height > MAX_LENS_PIXELS
    || make !== "Arashi Vision" || !model) return undefined;
  const equirectangular = xmpValue(xmp, "GPano:ProjectionType")?.toLowerCase() === "equirectangular";
  const panoramaViewer = xmpValue(xmp, "GPano:UsePanoramaViewer")?.toLowerCase() === "true";
  if (equirectangular || panoramaViewer) {
    if (!equirectangular || !panoramaViewer) return undefined;
    if (!device && model !== GENERIC_INSTA360_MODEL) return undefined;
    if (!fullPanoramaMatches(xmp, width, height)) return undefined;
    return { kind: "photo", layout: "equirectangular", device: device ?? "Insta360", width, height, make, model };
  }
  return device
    ? { kind: "photo", layout: "dual-fisheye", device, width, height, make, model }
    : undefined;
}

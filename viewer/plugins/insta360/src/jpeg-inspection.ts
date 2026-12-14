import { insta360DeviceName } from "./insv-metadata";

export interface Insta360PhotoInspection {
  readonly kind: "photo";
  /** Short model name such as `X3` or `ONE X2`. */
  readonly device: string;
  readonly width: number;
  readonly height: number;
  readonly make: string;
  readonly model: string;
}

const MIN_LENS_PIXELS = 512;
/** Each lens becomes one bitmap/texture; 8192 stays within common WebGL texture limits. */
const MAX_LENS_PIXELS = 8192;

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

export function inspectInsta360Photo(bytes: Uint8Array): Insta360PhotoInspection | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let offset = 2;
  let width: number | undefined;
  let height: number | undefined;
  let make: string | undefined;
  let model: string | undefined;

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
    }
    offset = segmentEnd;
  }

  const device = insta360DeviceName(model);
  return width && height && width === height * 2 && height >= MIN_LENS_PIXELS && height <= MAX_LENS_PIXELS
    && make === "Arashi Vision" && model && device
    ? { kind: "photo", device, width, height, make, model }
    : undefined;
}

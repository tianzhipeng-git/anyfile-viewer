import { ViewerError, selectMessages, type Locale } from "@anyfile/viewer-protocol";
import { ktx2DimensionsFromBytes } from "./gltf-ktx2";

export const MAX_TEXTURE_PIXELS = 64 * 1024 * 1024;

// 256 MiB of decoded RGBA pixels, excluding mipmaps and renderer overhead.
export function checkTexturePixelBudget(pixels: number, locale: Locale) {
  if (pixels <= MAX_TEXTURE_PIXELS) return;
  const count = pixels.toLocaleString(locale);
  const maximum = MAX_TEXTURE_PIXELS.toLocaleString(locale);
  throw new ViewerError("resource-limit", selectMessages(locale, {
    en: `Model textures contain ${count} pixels; the viewer limit is ${maximum} pixels (256 MiB decoded RGBA).`,
    "zh-CN": `模型纹理共有 ${count} 像素，查看器上限为 ${maximum} 像素（解码为 RGBA 后 256 MiB）。`,
  }));
}

export function imagePixelsFromBytes(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0, height = 0;
  if (bytes.length >= 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a && view.getUint32(12) === 0x49484452) {
    width = view.getUint32(16); height = view.getUint32(20);
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 0xff) throw new Error("Invalid JPEG marker");
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker >= 0xd0 && marker <= 0xd7) continue;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
        if (length < 8) throw new Error("Invalid JPEG frame");
        height = view.getUint16(offset + 3); width = view.getUint16(offset + 5); break;
      }
      offset += length;
    }
  } else if (
    bytes.length >= 30
    && view.getUint32(0) === 0x52494646 // RIFF
    && view.getUint32(8) === 0x57454250 // WEBP
  ) {
    const chunk = view.getUint32(12);
    if (chunk === 0x56503858 && bytes.length >= 30) {
      // VP8X extended WebP: 24-bit little-endian (width - 1), (height - 1) at bytes 24..29
      width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    } else if (chunk === 0x5650384c && bytes.length >= 25 && bytes[20] === 0x2f) {
      // VP8L lossless WebP: 14-bit (width - 1), 14-bit (height - 1) packed at bytes 21..24
      const bits = view.getUint32(21, true);
      width = 1 + (bits & 0x3fff);
      height = 1 + ((bits >>> 14) & 0x3fff);
    } else if (chunk === 0x56503820 && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      // VP8 lossy WebP keyframe start code 9d 01 2a at bytes 23..25
      width = view.getUint16(26, true) & 0x3fff;
      height = view.getUint16(28, true) & 0x3fff;
    }
  } else {
    const ktx2 = ktx2DimensionsFromBytes(bytes);
    if (ktx2) {
      width = ktx2.width;
      height = ktx2.height;
    }
  }
  if (!width || !height) throw new Error("Only bounded PNG/JPEG/WebP/KTX2 textures are supported");
  if (width > 8192 || height > 8192 || width * height > 16_777_216) throw new RangeError("Texture pixel budget");
  return width * height;
}

export async function imagePixels(blob: Blob) {
  if (blob.size > 16 * 1024 * 1024) throw new RangeError("Encoded texture budget");
  return imagePixelsFromBytes(new Uint8Array(await blob.slice(0, 256 * 1024).arrayBuffer()));
}

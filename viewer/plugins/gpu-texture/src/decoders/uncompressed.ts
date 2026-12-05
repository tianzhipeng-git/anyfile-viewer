import type { UncompressedLayout } from "../types";

export function float16ToFloat32(h: number): number {
  const s = (h & 0x8000) !== 0 ? -1 : 1;
  const e = (h >>> 10) & 0x1f;
  const f = h & 0x03ff;
  if (e === 0) {
    return s * Math.pow(2, -14) * (f / 1024);
  }
  if (e === 31) {
    return f === 0 ? s * Infinity : NaN;
  }
  return s * Math.pow(2, e - 15) * (1 + f / 1024);
}

function decodeFloat11(v: number): number {
  const e = (v >>> 6) & 0x1f;
  const m = v & 0x3f;
  if (e === 0) return Math.pow(2, -14) * (m / 64);
  if (e === 31) return m === 0 ? Infinity : NaN;
  return Math.pow(2, e - 15) * (1 + m / 64);
}

function decodeFloat10(v: number): number {
  const e = (v >>> 5) & 0x1f;
  const m = v & 0x1f;
  if (e === 0) return Math.pow(2, -14) * (m / 32);
  if (e === 31) return m === 0 ? Infinity : NaN;
  return Math.pow(2, e - 15) * (1 + m / 32);
}

function snorm8ToU8(v: number): number {
  const s = v > 127 ? v - 256 : v;
  const norm = Math.max(-1, s / 127);
  return Math.round((norm * 0.5 + 0.5) * 255);
}

function snorm16ToU8(v: number): number {
  const norm = Math.max(-1, v / 32767);
  return Math.round((norm * 0.5 + 0.5) * 255);
}

export function decodeUncompressedLdr(
  src: Uint8Array,
  width: number,
  height: number,
  layout: UncompressedLayout,
): Uint8ClampedArray {
  const pixelCount = width * height;
  const out = new Uint8ClampedArray(pixelCount * 4);
  const view = new DataView(src.buffer, src.byteOffset, src.byteLength);

  switch (layout) {
    case "rgba8": {
      const len = Math.min(src.byteLength, out.length);
      out.set(src.subarray(0, len));
      break;
    }
    case "bgra8": {
      for (let i = 0; i < pixelCount; i += 1) {
        const s = i * 4;
        const d = i * 4;
        out[d] = src[s + 2] ?? 0;
        out[d + 1] = src[s + 1] ?? 0;
        out[d + 2] = src[s] ?? 0;
        out[d + 3] = src[s + 3] ?? 255;
      }
      break;
    }
    case "abgr8": {
      for (let i = 0; i < pixelCount; i += 1) {
        const s = i * 4;
        const d = i * 4;
        out[d] = src[s + 3] ?? 0;
        out[d + 1] = src[s + 2] ?? 0;
        out[d + 2] = src[s + 1] ?? 0;
        out[d + 3] = src[s] ?? 255;
      }
      break;
    }
    case "rgb8": {
      for (let i = 0; i < pixelCount; i += 1) {
        const s = i * 3;
        const d = i * 4;
        out[d] = src[s] ?? 0;
        out[d + 1] = src[s + 1] ?? 0;
        out[d + 2] = src[s + 2] ?? 0;
        out[d + 3] = 255;
      }
      break;
    }
    case "bgr8": {
      for (let i = 0; i < pixelCount; i += 1) {
        const s = i * 3;
        const d = i * 4;
        out[d] = src[s + 2] ?? 0;
        out[d + 1] = src[s + 1] ?? 0;
        out[d + 2] = src[s] ?? 0;
        out[d + 3] = 255;
      }
      break;
    }
    case "r8": {
      for (let i = 0; i < pixelCount; i += 1) {
        const v = src[i] ?? 0;
        const d = i * 4;
        out[d] = v;
        out[d + 1] = v;
        out[d + 2] = v;
        out[d + 3] = 255;
      }
      break;
    }
    case "r8-snorm": {
      for (let i = 0; i < pixelCount; i += 1) {
        const v = snorm8ToU8(src[i] ?? 0);
        const d = i * 4;
        out[d] = v;
        out[d + 1] = v;
        out[d + 2] = v;
        out[d + 3] = 255;
      }
      break;
    }
    case "rg8": {
      for (let i = 0; i < pixelCount; i += 1) {
        const s = i * 2;
        const d = i * 4;
        out[d] = src[s] ?? 0;
        out[d + 1] = src[s + 1] ?? 0;
        out[d + 2] = 0;
        out[d + 3] = 255;
      }
      break;
    }
    case "rg8-snorm": {
      for (let i = 0; i < pixelCount; i += 1) {
        const s = i * 2;
        const d = i * 4;
        out[d] = snorm8ToU8(src[s] ?? 0);
        out[d + 1] = snorm8ToU8(src[s + 1] ?? 0);
        out[d + 2] = 128;
        out[d + 3] = 255;
      }
      break;
    }
    case "rgba8-snorm": {
      for (let i = 0; i < pixelCount; i += 1) {
        const s = i * 4;
        const d = i * 4;
        out[d] = snorm8ToU8(src[s] ?? 0);
        out[d + 1] = snorm8ToU8(src[s + 1] ?? 0);
        out[d + 2] = snorm8ToU8(src[s + 2] ?? 0);
        out[d + 3] = snorm8ToU8(src[s + 3] ?? 127);
      }
      break;
    }
    case "l8": {
      for (let i = 0; i < pixelCount; i += 1) {
        const v = src[i] ?? 0;
        const d = i * 4;
        out[d] = v;
        out[d + 1] = v;
        out[d + 2] = v;
        out[d + 3] = 255;
      }
      break;
    }
    case "a8": {
      for (let i = 0; i < pixelCount; i += 1) {
        const d = i * 4;
        out[d] = 255;
        out[d + 1] = 255;
        out[d + 2] = 255;
        out[d + 3] = src[i] ?? 0;
      }
      break;
    }
    case "la88": {
      for (let i = 0; i < pixelCount; i += 1) {
        const s = i * 2;
        const v = src[s] ?? 0;
        const d = i * 4;
        out[d] = v;
        out[d + 1] = v;
        out[d + 2] = v;
        out[d + 3] = src[s + 1] ?? 255;
      }
      break;
    }
    case "r16": {
      for (let i = 0; i < pixelCount; i += 1) {
        const v = view.getUint16(i * 2, true) >>> 8;
        const d = i * 4;
        out[d] = v;
        out[d + 1] = v;
        out[d + 2] = v;
        out[d + 3] = 255;
      }
      break;
    }
    case "r16-snorm": {
      for (let i = 0; i < pixelCount; i += 1) {
        const v = snorm16ToU8(view.getInt16(i * 2, true));
        const d = i * 4;
        out[d] = v;
        out[d + 1] = v;
        out[d + 2] = v;
        out[d + 3] = 255;
      }
      break;
    }
    case "rg16": {
      for (let i = 0; i < pixelCount; i += 1) {
        const d = i * 4;
        out[d] = view.getUint16(i * 4, true) >>> 8;
        out[d + 1] = view.getUint16(i * 4 + 2, true) >>> 8;
        out[d + 2] = 0;
        out[d + 3] = 255;
      }
      break;
    }
    case "rg16-snorm": {
      for (let i = 0; i < pixelCount; i += 1) {
        const d = i * 4;
        out[d] = snorm16ToU8(view.getInt16(i * 4, true));
        out[d + 1] = snorm16ToU8(view.getInt16(i * 4 + 2, true));
        out[d + 2] = 128;
        out[d + 3] = 255;
      }
      break;
    }
    case "rgba16": {
      for (let i = 0; i < pixelCount; i += 1) {
        const s = i * 8;
        const d = i * 4;
        out[d] = view.getUint16(s, true) >>> 8;
        out[d + 1] = view.getUint16(s + 2, true) >>> 8;
        out[d + 2] = view.getUint16(s + 4, true) >>> 8;
        out[d + 3] = view.getUint16(s + 6, true) >>> 8;
      }
      break;
    }
    case "rgba16-snorm": {
      for (let i = 0; i < pixelCount; i += 1) {
        const s = i * 8;
        const d = i * 4;
        out[d] = snorm16ToU8(view.getInt16(s, true));
        out[d + 1] = snorm16ToU8(view.getInt16(s + 2, true));
        out[d + 2] = snorm16ToU8(view.getInt16(s + 4, true));
        out[d + 3] = snorm16ToU8(view.getInt16(s + 6, true));
      }
      break;
    }
    case "rgb565": {
      for (let i = 0; i < pixelCount; i += 1) {
        const p = view.getUint16(i * 2, true);
        const r = (p >>> 11) & 0x1f;
        const g = (p >>> 5) & 0x3f;
        const b = p & 0x1f;
        const d = i * 4;
        out[d] = (r << 3) | (r >>> 2);
        out[d + 1] = (g << 2) | (g >>> 4);
        out[d + 2] = (b << 3) | (b >>> 2);
        out[d + 3] = 255;
      }
      break;
    }
    case "rgba4444": {
      for (let i = 0; i < pixelCount; i += 1) {
        const p = view.getUint16(i * 2, true);
        const b = p & 0xf;
        const g = (p >>> 4) & 0xf;
        const r = (p >>> 8) & 0xf;
        const a = (p >>> 12) & 0xf;
        const d = i * 4;
        out[d] = (r << 4) | r;
        out[d + 1] = (g << 4) | g;
        out[d + 2] = (b << 4) | b;
        out[d + 3] = (a << 4) | a;
      }
      break;
    }
    case "rgb5a1": {
      for (let i = 0; i < pixelCount; i += 1) {
        const p = view.getUint16(i * 2, true);
        const b = p & 0x1f;
        const g = (p >>> 5) & 0x1f;
        const r = (p >>> 10) & 0x1f;
        const a = (p >>> 15) & 0x1;
        const d = i * 4;
        out[d] = (r << 3) | (r >>> 2);
        out[d + 1] = (g << 3) | (g >>> 2);
        out[d + 2] = (b << 3) | (b >>> 2);
        out[d + 3] = a ? 255 : 0;
      }
      break;
    }
    case "rgb10a2": {
      for (let i = 0; i < pixelCount; i += 1) {
        const p = view.getUint32(i * 4, true);
        const d = i * 4;
        out[d] = Math.round(((p & 0x3ff) / 1023) * 255);
        out[d + 1] = Math.round((((p >>> 10) & 0x3ff) / 1023) * 255);
        out[d + 2] = Math.round((((p >>> 20) & 0x3ff) / 1023) * 255);
        out[d + 3] = Math.round((((p >>> 30) & 0x3) / 3) * 255);
      }
      break;
    }
    default:
      break;
  }

  return out;
}

export function decodeUncompressedHdr(
  src: Uint8Array,
  width: number,
  height: number,
  layout: UncompressedLayout,
): Float32Array {
  const pixelCount = width * height;
  const out = new Float32Array(pixelCount * 4);
  const view = new DataView(src.buffer, src.byteOffset, src.byteLength);

  switch (layout) {
    case "r16f": {
      for (let i = 0; i < pixelCount; i += 1) {
        const v = float16ToFloat32(view.getUint16(i * 2, true));
        const d = i * 4;
        out[d] = v;
        out[d + 1] = v;
        out[d + 2] = v;
        out[d + 3] = 1;
      }
      break;
    }
    case "rg16f": {
      for (let i = 0; i < pixelCount; i += 1) {
        const d = i * 4;
        out[d] = float16ToFloat32(view.getUint16(i * 4, true));
        out[d + 1] = float16ToFloat32(view.getUint16(i * 4 + 2, true));
        out[d + 2] = 0;
        out[d + 3] = 1;
      }
      break;
    }
    case "rgba16f": {
      for (let i = 0; i < pixelCount; i += 1) {
        const s = i * 8;
        const d = i * 4;
        out[d] = float16ToFloat32(view.getUint16(s, true));
        out[d + 1] = float16ToFloat32(view.getUint16(s + 2, true));
        out[d + 2] = float16ToFloat32(view.getUint16(s + 4, true));
        out[d + 3] = float16ToFloat32(view.getUint16(s + 6, true));
      }
      break;
    }
    case "r32f": {
      for (let i = 0; i < pixelCount; i += 1) {
        const v = view.getFloat32(i * 4, true);
        const d = i * 4;
        out[d] = v;
        out[d + 1] = v;
        out[d + 2] = v;
        out[d + 3] = 1;
      }
      break;
    }
    case "rg32f": {
      for (let i = 0; i < pixelCount; i += 1) {
        const d = i * 4;
        out[d] = view.getFloat32(i * 8, true);
        out[d + 1] = view.getFloat32(i * 8 + 4, true);
        out[d + 2] = 0;
        out[d + 3] = 1;
      }
      break;
    }
    case "rgb32f": {
      for (let i = 0; i < pixelCount; i += 1) {
        const s = i * 12;
        const d = i * 4;
        out[d] = view.getFloat32(s, true);
        out[d + 1] = view.getFloat32(s + 4, true);
        out[d + 2] = view.getFloat32(s + 8, true);
        out[d + 3] = 1;
      }
      break;
    }
    case "rgba32f": {
      for (let i = 0; i < pixelCount; i += 1) {
        const s = i * 16;
        const d = i * 4;
        out[d] = view.getFloat32(s, true);
        out[d + 1] = view.getFloat32(s + 4, true);
        out[d + 2] = view.getFloat32(s + 8, true);
        out[d + 3] = view.getFloat32(s + 12, true);
      }
      break;
    }
    case "r11g11b10f": {
      for (let i = 0; i < pixelCount; i += 1) {
        const p = view.getUint32(i * 4, true);
        const d = i * 4;
        out[d] = decodeFloat11(p & 0x7ff);
        out[d + 1] = decodeFloat11((p >>> 11) & 0x7ff);
        out[d + 2] = decodeFloat10((p >>> 22) & 0x3ff);
        out[d + 3] = 1;
      }
      break;
    }
    case "rgb9e5": {
      for (let i = 0; i < pixelCount; i += 1) {
        const p = view.getUint32(i * 4, true);
        const exp = (p >>> 27) & 0x1f;
        const scale = Math.pow(2, exp - 15 - 9);
        const d = i * 4;
        out[d] = (p & 0x1ff) * scale;
        out[d + 1] = ((p >>> 9) & 0x1ff) * scale;
        out[d + 2] = ((p >>> 18) & 0x1ff) * scale;
        out[d + 3] = 1;
      }
      break;
    }
    default:
      break;
  }

  return out;
}

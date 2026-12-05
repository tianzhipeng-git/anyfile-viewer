// BC6H (BPTC_FLOAT) HDR block decoder per Microsoft D3D11 / Khronos Data Format Specification.
// Supports both UF16 (unsigned) and SF16 (signed) 16-bit half-float outputs as linear Float32 RGBA.

import { float16ToFloat32 } from "./uncompressed";

const WEIGHT3 = [0, 9, 18, 27, 37, 46, 55, 64] as const;
const WEIGHT4 = [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64] as const;

// 32 2-subset partition masks (first 32 entries of BC7 PART2)
const PART2_32: readonly number[] = [
  0xcccc, 0x8888, 0xeeee, 0xecc8, 0xc880, 0xfeec, 0xfec8, 0xec80,
  0xc800, 0xffec, 0xfe80, 0xe800, 0xffe8, 0xff00, 0xfff0, 0xf000,
  0xf710, 0x008e, 0x7100, 0x08ce, 0x008c, 0x7310, 0x3100, 0x8cce,
  0x088c, 0x3110, 0x6666, 0x366c, 0x17e8, 0x0ff0, 0x718e, 0x399c,
];

const ANCHOR2_32: readonly number[] = [
  15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15,
  15, 2, 8, 2, 2, 8, 8, 15, 2, 8, 2, 2, 8, 8, 2, 2,
];

function getBits(src: Uint8Array, base: number, startBit: number, count: number): number {
  let v = 0;
  for (let i = 0; i < count; i += 1) {
    const pos = startBit + i;
    const byte = src[base + (pos >>> 3)]!;
    if (((byte >>> (pos & 7)) & 1) !== 0) {
      v |= 1 << i;
    }
  }
  return v;
}

function getBitsRev(src: Uint8Array, base: number, startBit: number, count: number): number {
  let v = 0;
  for (let i = 0; i < count; i += 1) {
    const pos = startBit + i;
    const byte = src[base + (pos >>> 3)]!;
    if (((byte >>> (pos & 7)) & 1) !== 0) {
      v |= 1 << (count - 1 - i);
    }
  }
  return v;
}

function signExtend(val: number, bits: number): number {
  const mask = 1 << (bits - 1);
  return (val & ((1 << bits) - 1)) - ((val & mask) ? (1 << bits) : 0);
}

function unquantizeBc6h(val: number, prec: number, signed: boolean): number {
  if (!signed) {
    if (prec >= 15) return val;
    if (val === 0) return 0;
    if (val === (1 << prec) - 1) return 0xffff;
    return (((val << 16) + 0x8000) >>> prec);
  }
  if (prec >= 16) return val;
  const neg = val < 0;
  const v = neg ? -val : val;
  let unq: number;
  if (v === 0) {
    unq = 0;
  } else if (v >= (1 << (prec - 1)) - 1) {
    unq = 0x7fff;
  } else {
    unq = ((v << 15) + 0x4000) >>> (prec - 1);
  }
  return neg ? -unq : unq;
}

function finishUnquantize(val: number, signed: boolean): number {
  if (!signed) {
    const half = (val * 31) >>> 6;
    return float16ToFloat32(Math.min(0x7bff, Math.max(0, half)));
  }
  const scaled = val < 0 ? -((-val * 31) >>> 5) : (val * 31) >>> 5;
  if (scaled < 0) {
    const mag = Math.min(0x7bff, -scaled);
    return float16ToFloat32(0x8000 | mag);
  }
  return float16ToFloat32(Math.min(0x7bff, scaled));
}

function decodeBc6hBlock(src: Uint8Array, offset: number, signed: boolean, outRgba: Float32Array): void {
  const mode5 = getBits(src, offset, 0, 5);
  const mode2 = mode5 & 3;

  // Determine mode index (0..13), precision, delta bits, and endpoints
  let epBits = 0;
  let transformed = true;
  let isOneSubset = false;
  let partition = 0;
  let deltaBits: [number, number, number] = [0, 0, 0];
  const r = [0, 0, 0, 0];
  const g = [0, 0, 0, 0];
  const b = [0, 0, 0, 0];
  let indexStartBit = 82;

  const gB = (pos: number, len: number) => getBits(src, offset, pos, len);
  const gR = (pos: number, len: number) => getBitsRev(src, offset, pos, len);

  if (mode2 === 0) {
    // Mode 0: 2-subset, 10-bit endpoints, 5,5,5 delta
    epBits = 10; deltaBits = [5, 5, 5];
    r[0] = gB(5, 10); g[0] = gB(15, 10); b[0] = gB(25, 10);
    r[1] = gB(35, 5); g[1] = gB(45, 5); b[1] = gB(55, 5);
    r[2] = gB(65, 5); g[2] = gB(41, 4) | (gB(2, 1) << 4); b[2] = gB(61, 4) | (gB(3, 1) << 4);
    r[3] = gB(71, 5); g[3] = gB(51, 4) | (gB(40, 1) << 4); b[3] = gB(50, 1) | (gB(60, 1) << 1) | (gB(70, 1) << 2) | (gB(76, 1) << 3) | (gB(4, 1) << 4);
    partition = gB(77, 5);
  } else if (mode2 === 1) {
    // Mode 1: 2-subset, 7-bit endpoints, 6,6,6 delta
    epBits = 7; deltaBits = [6, 6, 6];
    r[0] = gB(5, 7); g[0] = gB(15, 7); b[0] = gB(25, 7);
    r[1] = gB(35, 6); g[1] = gB(45, 6); b[1] = gB(55, 6);
    r[2] = gB(65, 6); g[2] = gB(41, 4) | (gB(24, 1) << 4) | (gB(2, 1) << 5); b[2] = gB(61, 4) | (gB(14, 1) << 4) | (gB(22, 1) << 5);
    r[3] = gB(71, 6); g[3] = gB(51, 4) | (gB(3, 2) << 4); b[3] = gB(12, 2) | (gB(23, 1) << 2) | (gB(32, 3) << 3);
    partition = gB(77, 5);
  } else if (mode5 === 2) {
    // Mode 2: 2-subset, 11-bit, 5,4,4 delta
    epBits = 11; deltaBits = [5, 4, 4];
    r[0] = gB(5, 10) | (gB(40, 1) << 10); g[0] = gB(15, 10) | (gB(49, 1) << 10); b[0] = gB(25, 10) | (gB(59, 1) << 10);
    r[1] = gB(35, 5); g[1] = gB(45, 4); b[1] = gB(55, 4);
    r[2] = gB(65, 5); g[2] = gB(41, 4); b[2] = gB(61, 4);
    r[3] = gB(71, 5); g[3] = gB(51, 4); b[3] = gB(50, 1) | (gB(60, 1) << 1) | (gB(70, 1) << 2) | (gB(76, 1) << 3);
    partition = gB(77, 5);
  } else if (mode5 === 6) {
    // Mode 3: 2-subset, 11-bit, 4,5,4 delta
    epBits = 11; deltaBits = [4, 5, 4];
    r[0] = gB(5, 10) | (gB(39, 1) << 10); g[0] = gB(15, 10) | (gB(50, 1) << 10); b[0] = gB(25, 10) | (gB(59, 1) << 10);
    r[1] = gB(35, 4); g[1] = gB(45, 5); b[1] = gB(55, 4);
    r[2] = gB(65, 4); g[2] = gB(41, 4) | (gB(75, 1) << 4); b[2] = gB(61, 4);
    r[3] = gB(71, 4); g[3] = gB(51, 4) | (gB(40, 1) << 4); b[3] = gB(69, 1) | (gB(60, 1) << 1) | (gB(70, 1) << 2) | (gB(76, 1) << 3);
    partition = gB(77, 5);
  } else if (mode5 === 10) {
    // Mode 4: 2-subset, 11-bit, 4,4,5 delta
    epBits = 11; deltaBits = [4, 4, 5];
    r[0] = gB(5, 10) | (gB(39, 1) << 10); g[0] = gB(15, 10) | (gB(49, 1) << 10); b[0] = gB(25, 10) | (gB(60, 1) << 10);
    r[1] = gB(35, 4); g[1] = gB(45, 4); b[1] = gB(55, 5);
    r[2] = gB(65, 4); g[2] = gB(41, 4); b[2] = gB(61, 4) | (gB(40, 1) << 4);
    r[3] = gB(71, 4); g[3] = gB(51, 4); b[3] = gB(50, 1) | (gB(69, 2) << 1) | (gB(76, 1) << 3) | (gB(75, 1) << 4);
    partition = gB(77, 5);
  } else if (mode5 === 14) {
    // Mode 5: 2-subset, 9-bit, 5,5,5 delta
    epBits = 9; deltaBits = [5, 5, 5];
    r[0] = gB(5, 9); g[0] = gB(15, 9); b[0] = gB(25, 9);
    r[1] = gB(35, 5); g[1] = gB(45, 5); b[1] = gB(55, 5);
    r[2] = gB(65, 5); g[2] = gB(41, 4) | (gB(24, 1) << 4); b[2] = gB(61, 4) | (gB(14, 1) << 4);
    r[3] = gB(71, 5); g[3] = gB(51, 4) | (gB(40, 1) << 4); b[3] = gB(50, 1) | (gB(60, 1) << 1) | (gB(70, 1) << 2) | (gB(76, 1) << 3) | (gB(34, 1) << 4);
    partition = gB(77, 5);
  } else if (mode5 === 18) {
    // Mode 6: 2-subset, 8-bit, 6,5,5 delta
    epBits = 8; deltaBits = [6, 5, 5];
    r[0] = gB(5, 8); g[0] = gB(15, 8); b[0] = gB(25, 8);
    r[1] = gB(35, 6); g[1] = gB(45, 5); b[1] = gB(55, 5);
    r[2] = gB(65, 6); g[2] = gB(41, 4) | (gB(24, 1) << 4); b[2] = gB(61, 4) | (gB(14, 1) << 4);
    r[3] = gB(71, 6); g[3] = gB(51, 4) | (gB(13, 1) << 4); b[3] = gB(50, 1) | (gB(60, 1) << 1) | (gB(23, 1) << 2) | (gB(33, 1) << 3) | (gB(34, 1) << 4);
    partition = gB(77, 5);
  } else if (mode5 === 22) {
    // Mode 7: 2-subset, 8-bit, 5,6,5 delta
    epBits = 8; deltaBits = [5, 6, 5];
    r[0] = gB(5, 8); g[0] = gB(15, 8); b[0] = gB(25, 8);
    r[1] = gB(35, 5); g[1] = gB(45, 6); b[1] = gB(55, 5);
    r[2] = gB(65, 5); g[2] = gB(41, 4) | (gB(24, 1) << 4) | (gB(23, 1) << 5); b[2] = gB(61, 4) | (gB(14, 1) << 4);
    r[3] = gB(71, 5); g[3] = gB(51, 4) | (gB(40, 1) << 4) | (gB(33, 1) << 5); b[3] = gB(13, 1) | (gB(60, 1) << 1) | (gB(70, 1) << 2) | (gB(76, 1) << 3) | (gB(34, 1) << 4);
    partition = gB(77, 5);
  } else if (mode5 === 26) {
    // Mode 8: 2-subset, 8-bit, 5,5,6 delta
    epBits = 8; deltaBits = [5, 5, 6];
    r[0] = gB(5, 8); g[0] = gB(15, 8); b[0] = gB(25, 8);
    r[1] = gB(35, 5); g[1] = gB(45, 5); b[1] = gB(55, 6);
    r[2] = gB(65, 5); g[2] = gB(41, 4) | (gB(24, 1) << 4); b[2] = gB(61, 4) | (gB(14, 1) << 4) | (gB(23, 1) << 5);
    r[3] = gB(71, 5); g[3] = gB(51, 4) | (gB(40, 1) << 4); b[3] = gB(50, 1) | (gB(13, 1) << 1) | (gB(70, 1) << 2) | (gB(76, 1) << 3) | (gB(34, 1) << 4) | (gB(33, 1) << 5);
    partition = gB(77, 5);
  } else if (mode5 === 30) {
    // Mode 9: 2-subset, 6-bit, untransformed
    epBits = 6; transformed = false;
    r[0] = gB(5, 6); g[0] = gB(15, 6); b[0] = gB(25, 6);
    r[1] = gB(35, 6); g[1] = gB(45, 6); b[1] = gB(55, 6);
    r[2] = gB(65, 6); g[2] = gB(41, 4) | (gB(24, 1) << 4) | (gB(21, 1) << 5); b[2] = gB(61, 4) | (gB(14, 1) << 4) | (gB(22, 1) << 5);
    r[3] = gB(71, 6); g[3] = gB(51, 4) | (gB(11, 1) << 4) | (gB(31, 1) << 5); b[3] = gB(12, 2) | (gB(23, 1) << 2) | (gB(32, 3) << 3);
    partition = gB(77, 5);
  } else if (mode5 === 3) {
    // Mode 10: 1-subset, 10-bit, untransformed
    epBits = 10; transformed = false; isOneSubset = true; indexStartBit = 65;
    r[0] = gB(5, 10); g[0] = gB(15, 10); b[0] = gB(25, 10);
    r[1] = gB(35, 10); g[1] = gB(45, 10); b[1] = gB(55, 10);
  } else if (mode5 === 7) {
    // Mode 11: 1-subset, 11-bit, 9,9,9 delta
    epBits = 11; deltaBits = [9, 9, 9]; isOneSubset = true; indexStartBit = 65;
    r[0] = gB(5, 10) | (gB(44, 1) << 10); g[0] = gB(15, 10) | (gB(54, 1) << 10); b[0] = gB(25, 10) | (gB(64, 1) << 10);
    r[1] = gB(35, 9); g[1] = gB(45, 9); b[1] = gB(55, 9);
  } else if (mode5 === 11) {
    // Mode 12: 1-subset, 12-bit, 8,8,8 delta
    epBits = 12; deltaBits = [8, 8, 8]; isOneSubset = true; indexStartBit = 65;
    r[0] = gB(5, 10) | (gR(43, 2) << 10); g[0] = gB(15, 10) | (gR(53, 2) << 10); b[0] = gB(25, 10) | (gR(63, 2) << 10);
    r[1] = gB(35, 8); g[1] = gB(45, 8); b[1] = gB(55, 8);
  } else if (mode5 === 15) {
    // Mode 13: 1-subset, 16-bit, 4,4,4 delta
    epBits = 16; deltaBits = [4, 4, 4]; isOneSubset = true; indexStartBit = 65;
    r[0] = gB(5, 10) | (gR(39, 6) << 10); g[0] = gB(15, 10) | (gR(49, 6) << 10); b[0] = gB(25, 10) | (gR(59, 6) << 10);
    r[1] = gB(35, 4); g[1] = gB(45, 4); b[1] = gB(55, 4);
  } else {
    // Reserved mode
    outRgba.fill(0);
    return;
  }

  const numEndpoints = isOneSubset ? 2 : 4;
  if (signed) {
    r[0] = signExtend(r[0]!, epBits);
    g[0] = signExtend(g[0]!, epBits);
    b[0] = signExtend(b[0]!, epBits);
    if (!transformed) {
      for (let i = 1; i < numEndpoints; i += 1) {
        r[i] = signExtend(r[i]!, epBits);
        g[i] = signExtend(g[i]!, epBits);
        b[i] = signExtend(b[i]!, epBits);
      }
    }
  }

  if (transformed) {
    const mask = (1 << epBits) - 1;
    for (let i = 1; i < numEndpoints; i += 1) {
      const dr = signExtend(r[i]!, deltaBits[0]);
      const dg = signExtend(g[i]!, deltaBits[1]);
      const db = signExtend(b[i]!, deltaBits[2]);
      r[i] = (r[0]! + dr) & mask;
      g[i] = (g[0]! + dg) & mask;
      b[i] = (b[0]! + db) & mask;
      if (signed) {
        r[i] = signExtend(r[i]!, epBits);
        g[i] = signExtend(g[i]!, epBits);
        b[i] = signExtend(b[i]!, epBits);
      }
    }
  }

  for (let i = 0; i < numEndpoints; i += 1) {
    r[i] = unquantizeBc6h(r[i]!, epBits, signed);
    g[i] = unquantizeBc6h(g[i]!, epBits, signed);
    b[i] = unquantizeBc6h(b[i]!, epBits, signed);
  }

  const idxBits = isOneSubset ? 4 : 3;
  const anchor2 = isOneSubset ? -1 : ANCHOR2_32[partition]!;
  let bitPos = indexStartBit;

  for (let i = 0; i < 16; i += 1) {
    const isAnc = i === 0 || i === anchor2;
    const len = isAnc ? idxBits - 1 : idxBits;
    const idx = getBits(src, offset, bitPos, len);
    bitPos += len;

    const subset = isOneSubset ? 0 : ((PART2_32[partition]! >>> i) & 1);
    const e0 = subset * 2;
    const e1 = e0 + 1;
    const w = isOneSubset ? WEIGHT4[idx]! : WEIGHT3[idx]!;

    const cr = ((64 - w) * r[e0]! + w * r[e1]! + 32) >> 6;
    const cg = ((64 - w) * g[e0]! + w * g[e1]! + 32) >> 6;
    const cb = ((64 - w) * b[e0]! + w * b[e1]! + 32) >> 6;

    const o = i * 4;
    outRgba[o] = finishUnquantize(cr, signed);
    outRgba[o + 1] = finishUnquantize(cg, signed);
    outRgba[o + 2] = finishUnquantize(cb, signed);
    outRgba[o + 3] = 1;
  }
}

export function decodeBc6h(
  src: Uint8Array,
  width: number,
  height: number,
  signed: boolean,
): Float32Array {
  const out = new Float32Array(width * height * 4);
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  const blockRgba = new Float32Array(64);

  let blockOffset = 0;
  for (let by = 0; by < blocksY; by += 1) {
    for (let bx = 0; bx < blocksX; bx += 1) {
      if (blockOffset + 16 > src.byteLength) return out;
      decodeBc6hBlock(src, blockOffset, signed, blockRgba);
      blockOffset += 16;

      for (let py = 0; py < 4; py += 1) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px += 1) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const s = (py * 4 + px) * 4;
          const d = (y * width + x) * 4;
          out[d] = blockRgba[s]!;
          out[d + 1] = blockRgba[s + 1]!;
          out[d + 2] = blockRgba[s + 2]!;
          out[d + 3] = blockRgba[s + 3]!;
        }
      }
    }
  }
  return out;
}

const ETC1_MODIFIER_TABLE: readonly (readonly number[])[] = [
  [2, 8, -2, -8],
  [5, 17, -5, -17],
  [9, 29, -9, -29],
  [13, 42, -13, -42],
  [18, 60, -18, -60],
  [24, 80, -24, -80],
  [33, 106, -33, -106],
  [47, 183, -47, -183],
];

const ETC2_DISTANCE_TABLE = [3, 6, 11, 16, 23, 32, 41, 64] as const;

const EAC_MODIFIER_TABLE: readonly (readonly number[])[] = [
  [-3, -6, -9, -15, 2, 5, 8, 14],
  [-3, -7, -10, -13, 2, 6, 9, 12],
  [-2, -5, -8, -13, 1, 4, 7, 12],
  [-2, -4, -6, -13, 1, 3, 5, 12],
  [-3, -6, -8, -12, 2, 5, 7, 11],
  [-3, -7, -9, -11, 2, 6, 8, 10],
  [-4, -7, -8, -11, 3, 6, 7, 10],
  [-3, -5, -8, -11, 2, 4, 7, 10],
  [-2, -6, -8, -10, 1, 5, 7, 9],
  [-2, -5, -8, -10, 1, 4, 7, 9],
  [-2, -4, -8, -10, 1, 3, 7, 9],
  [-2, -5, -7, -10, 1, 4, 6, 9],
  [-3, -4, -7, -10, 2, 3, 6, 9],
  [-1, -2, -3, -10, 0, 1, 2, 9],
  [-4, -6, -8, -9, 3, 5, 7, 8],
  [-3, -5, -7, -9, 2, 4, 6, 8],
];

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function extend4to8(v: number): number {
  return (v << 4) | v;
}

function extend5to8(v: number): number {
  return (v << 3) | (v >>> 2);
}

function extend6to8(v: number): number {
  return (v << 2) | (v >>> 4);
}

function extend7to8(v: number): number {
  return (v << 1) | (v >>> 6);
}

function signExtend3(v: number): number {
  return v >= 4 ? v - 8 : v;
}

function decodeEacChannelBlock(
  src: Uint8Array,
  offset: number,
  signed: boolean,
  out16: Uint8Array,
): void {
  const baseRaw = src[offset]!;
  const mulAndTable = src[offset + 1]!;
  const multiplier = mulAndTable >>> 4;
  const tableIdx = mulAndTable & 0xf;
  const table = EAC_MODIFIER_TABLE[tableIdx]!;

  // 48-bit big-endian pixel indices (3 bits per pixel, column-major)
  const hi = (src[offset + 2]! << 16) | (src[offset + 3]! << 8) | src[offset + 4]!;
  const lo = (src[offset + 5]! << 16) | (src[offset + 6]! << 8) | src[offset + 7]!;

  for (let i = 0; i < 16; i += 1) {
    const bitShift = (15 - i) * 3;
    const code = bitShift >= 24 ? (hi >>> (bitShift - 24)) & 7 : (lo >>> bitShift) & 7;
    const mod = table[code]!;
    const px = i >>> 2;
    const py = i & 3;
    if (signed) {
      const base = baseRaw > 127 ? baseRaw - 256 : baseRaw;
      const val = base * 8 + (multiplier === 0 ? mod : mod * multiplier * 8);
      const norm = Math.max(-1, Math.min(1, val / 1023));
      out16[py * 4 + px] = Math.round((norm * 0.5 + 0.5) * 255);
    } else {
      const val = baseRaw * 8 + 4 + (multiplier === 0 ? mod : mod * multiplier * 8);
      out16[py * 4 + px] = clamp255(Math.round((val / 2047) * 255));
    }
  }
}

function decodeEtc2ColorBlock(
  src: Uint8Array,
  offset: number,
  allowEtc2Modes: boolean,
  punchThroughAlpha: boolean,
  rgba: Uint8Array,
): void {
  const hi =
    ((src[offset]! << 24) | (src[offset + 1]! << 16) | (src[offset + 2]! << 8) | src[offset + 3]!) >>> 0;
  const lo =
    ((src[offset + 4]! << 24) | (src[offset + 5]! << 16) | (src[offset + 6]! << 8) | src[offset + 7]!) >>> 0;

  const diffBit = (hi >>> 1) & 1;
  const flipBit = hi & 1;

  if (allowEtc2Modes && (diffBit === 1 || punchThroughAlpha)) {
    const r = (hi >>> 27) & 0x1f;
    const dr = signExtend3((hi >>> 24) & 0x7);
    const g = (hi >>> 19) & 0x1f;
    const dg = signExtend3((hi >>> 16) & 0x7);
    const b = (hi >>> 11) & 0x1f;
    const db = signExtend3((hi >>> 8) & 0x7);

    // T-mode
    if (r + dr < 0 || r + dr > 31) {
      const r1 = extend4to8((((hi >>> 27) & 3) << 2) | ((hi >>> 24) & 3));
      const g1 = extend4to8((hi >>> 20) & 0xf);
      const b1 = extend4to8((hi >>> 16) & 0xf);
      const r2 = extend4to8((hi >>> 12) & 0xf);
      const g2 = extend4to8((hi >>> 8) & 0xf);
      const b2 = extend4to8((hi >>> 4) & 0xf);
      const d = ETC2_DISTANCE_TABLE[(((hi >>> 2) & 3) << 1) | (hi & 1)]!;
      const pal = [
        [r1, g1, b1, 255],
        [clamp255(r2 + d), clamp255(g2 + d), clamp255(b2 + d), 255],
        [r2, g2, b2, 255],
        [clamp255(r2 - d), clamp255(g2 - d), clamp255(b2 - d), 255],
      ];
      for (let i = 0; i < 16; i += 1) {
        const px = i >>> 2;
        const py = i & 3;
        const idx = (((lo >>> (16 + i)) & 1) << 1) | ((lo >>> i) & 1);
        const c = pal[idx]!;
        const o = (py * 4 + px) * 4;
        if (punchThroughAlpha && diffBit === 0 && idx === 2) {
          rgba[o] = 0; rgba[o + 1] = 0; rgba[o + 2] = 0; rgba[o + 3] = 0;
        } else {
          rgba[o] = c[0]!; rgba[o + 1] = c[1]!; rgba[o + 2] = c[2]!; rgba[o + 3] = 255;
        }
      }
      return;
    }

    // H-mode
    if (g + dg < 0 || g + dg > 31) {
      const r1 = extend4to8((hi >>> 27) & 0xf);
      const g1 = extend4to8((((hi >>> 24) & 7) << 1) | ((hi >>> 20) & 1));
      const b1 = extend4to8((((hi >>> 19) & 1) << 3) | ((hi >>> 15) & 7));
      const r2 = extend4to8((hi >>> 11) & 0xf);
      const g2 = extend4to8((hi >>> 7) & 0xf);
      const b2 = extend4to8((hi >>> 3) & 0xf);
      const da = ((hi >>> 2) & 1) << 2 | ((hi & 1) << 1);
      const val1 = (r1 << 16) | (g1 << 8) | b1;
      const val2 = (r2 << 16) | (g2 << 8) | b2;
      const d = ETC2_DISTANCE_TABLE[da | (val1 >= val2 ? 1 : 0)]!;
      const pal = [
        [clamp255(r1 + d), clamp255(g1 + d), clamp255(b1 + d)],
        [clamp255(r1 - d), clamp255(g1 - d), clamp255(b1 - d)],
        [clamp255(r2 + d), clamp255(g2 + d), clamp255(b2 + d)],
        [clamp255(r2 - d), clamp255(g2 - d), clamp255(b2 - d)],
      ];
      for (let i = 0; i < 16; i += 1) {
        const px = i >>> 2;
        const py = i & 3;
        const idx = (((lo >>> (16 + i)) & 1) << 1) | ((lo >>> i) & 1);
        const c = pal[idx]!;
        const o = (py * 4 + px) * 4;
        if (punchThroughAlpha && diffBit === 0 && idx === 2) {
          rgba[o] = 0; rgba[o + 1] = 0; rgba[o + 2] = 0; rgba[o + 3] = 0;
        } else {
          rgba[o] = c[0]!; rgba[o + 1] = c[1]!; rgba[o + 2] = c[2]!; rgba[o + 3] = 255;
        }
      }
      return;
    }

    // Planar mode
    if (b + db < 0 || b + db > 31) {
      const ro = extend6to8((hi >>> 25) & 0x3f);
      const go = extend7to8((((hi >>> 24) & 1) << 6) | ((hi >>> 17) & 0x3f));
      const bo = extend6to8((((hi >>> 16) & 1) << 5) | (((hi >>> 11) & 3) << 3) | ((hi >>> 7) & 7));
      const rh = extend6to8((((hi >>> 2) & 0x1f) << 1) | (hi & 1));
      const gh = extend7to8((lo >>> 25) & 0x7f);
      const bh = extend6to8((lo >>> 19) & 0x3f);
      const rv = extend6to8((lo >>> 13) & 0x3f);
      const gv = extend7to8((lo >>> 6) & 0x7f);
      const bv = extend6to8(lo & 0x3f);
      for (let py = 0; py < 4; py += 1) {
        for (let px = 0; px < 4; px += 1) {
          const o = (py * 4 + px) * 4;
          rgba[o] = clamp255((px * (rh - ro) + py * (rv - ro) + 4 * ro + 2) >> 2);
          rgba[o + 1] = clamp255((px * (gh - go) + py * (gv - go) + 4 * go + 2) >> 2);
          rgba[o + 2] = clamp255((px * (bh - bo) + py * (bv - bo) + 4 * bo + 2) >> 2);
          rgba[o + 3] = 255;
        }
      }
      return;
    }
  }

  // Individual or Differential mode (ETC1 & ETC2)
  let r0: number, g0: number, b0: number;
  let r1: number, g1: number, b1: number;
  if (diffBit === 1 || punchThroughAlpha) {
    const rb = (hi >>> 27) & 0x1f;
    const gb = (hi >>> 19) & 0x1f;
    const bb = (hi >>> 11) & 0x1f;
    r0 = extend5to8(rb);
    g0 = extend5to8(gb);
    b0 = extend5to8(bb);
    r1 = extend5to8((rb + signExtend3((hi >>> 24) & 7)) & 0x1f);
    g1 = extend5to8((gb + signExtend3((hi >>> 16) & 7)) & 0x1f);
    b1 = extend5to8((bb + signExtend3((hi >>> 8) & 7)) & 0x1f);
  } else {
    r0 = extend4to8((hi >>> 28) & 0xf);
    r1 = extend4to8((hi >>> 24) & 0xf);
    g0 = extend4to8((hi >>> 20) & 0xf);
    g1 = extend4to8((hi >>> 16) & 0xf);
    b0 = extend4to8((hi >>> 12) & 0xf);
    b1 = extend4to8((hi >>> 8) & 0xf);
  }

  const t0 = ETC1_MODIFIER_TABLE[(hi >>> 5) & 7]!;
  const t1 = ETC1_MODIFIER_TABLE[(hi >>> 2) & 7]!;

  for (let i = 0; i < 16; i += 1) {
    const px = i >>> 2;
    const py = i & 3;
    const sub = flipBit ? (py >= 2 ? 1 : 0) : (px >= 2 ? 1 : 0);
    const msb = (lo >>> (16 + i)) & 1;
    const lsb = (lo >>> i) & 1;
    const code = (msb << 1) | lsb;
    const o = (py * 4 + px) * 4;

    if (punchThroughAlpha && diffBit === 0 && code === 2) {
      rgba[o] = 0; rgba[o + 1] = 0; rgba[o + 2] = 0; rgba[o + 3] = 0;
      continue;
    }

    const mod = punchThroughAlpha && diffBit === 0 && code === 0
      ? 0
      : (sub === 0 ? t0 : t1)[code]!;
    const br = sub === 0 ? r0 : r1;
    const bg = sub === 0 ? g0 : g1;
    const bb = sub === 0 ? b0 : b1;
    rgba[o] = clamp255(br + mod);
    rgba[o + 1] = clamp255(bg + mod);
    rgba[o + 2] = clamp255(bb + mod);
    rgba[o + 3] = 255;
  }
}

export function decodeEtc(
  src: Uint8Array,
  width: number,
  height: number,
  mode: "etc1" | "etc2-rgb" | "etc2-rgb-a1" | "etc2-rgba" | "eac-r11" | "eac-rg11",
  signed: boolean,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  const blockRgba = new Uint8Array(64);
  const chanA = new Uint8Array(16);
  const chanB = new Uint8Array(16);
  const blockSize = mode === "etc2-rgba" || mode === "eac-rg11" ? 16 : 8;

  let offset = 0;
  for (let by = 0; by < blocksY; by += 1) {
    for (let bx = 0; bx < blocksX; bx += 1) {
      if (offset + blockSize > src.byteLength) return out;

      if (mode === "eac-r11") {
        decodeEacChannelBlock(src, offset, signed, chanA);
        for (let i = 0; i < 16; i += 1) {
          const v = chanA[i]!;
          blockRgba[i * 4] = v;
          blockRgba[i * 4 + 1] = v;
          blockRgba[i * 4 + 2] = v;
          blockRgba[i * 4 + 3] = 255;
        }
      } else if (mode === "eac-rg11") {
        decodeEacChannelBlock(src, offset, signed, chanA);
        decodeEacChannelBlock(src, offset + 8, signed, chanB);
        for (let i = 0; i < 16; i += 1) {
          blockRgba[i * 4] = chanA[i]!;
          blockRgba[i * 4 + 1] = chanB[i]!;
          blockRgba[i * 4 + 2] = 0;
          blockRgba[i * 4 + 3] = 255;
        }
      } else if (mode === "etc2-rgba") {
        decodeEacChannelBlock(src, offset, false, chanA);
        decodeEtc2ColorBlock(src, offset + 8, true, false, blockRgba);
        for (let i = 0; i < 16; i += 1) {
          blockRgba[i * 4 + 3] = chanA[i]!;
        }
      } else {
        decodeEtc2ColorBlock(
          src,
          offset,
          mode !== "etc1",
          mode === "etc2-rgb-a1",
          blockRgba,
        );
      }

      offset += blockSize;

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

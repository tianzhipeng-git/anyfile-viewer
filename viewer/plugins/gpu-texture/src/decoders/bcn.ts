function unpack565(c: number, out: Uint8Array, idx: number): void {
  const r = (c >>> 11) & 0x1f;
  const g = (c >>> 5) & 0x3f;
  const b = c & 0x1f;
  out[idx] = (r << 3) | (r >>> 2);
  out[idx + 1] = (g << 2) | (g >>> 4);
  out[idx + 2] = (b << 3) | (b >>> 2);
}

function decodeBc1ColorBlock(
  src: Uint8Array,
  offset: number,
  palette: Uint8Array,
  allowPunchThrough: boolean,
): void {
  const c0 = src[offset]! | (src[offset + 1]! << 8);
  const c1 = src[offset + 2]! | (src[offset + 3]! << 8);
  unpack565(c0, palette, 0);
  palette[3] = 255;
  unpack565(c1, palette, 4);
  palette[7] = 255;

  if (!allowPunchThrough || c0 > c1) {
    palette[8] = Math.round((2 * palette[0]! + palette[4]!) / 3);
    palette[9] = Math.round((2 * palette[1]! + palette[5]!) / 3);
    palette[10] = Math.round((2 * palette[2]! + palette[6]!) / 3);
    palette[11] = 255;

    palette[12] = Math.round((palette[0]! + 2 * palette[4]!) / 3);
    palette[13] = Math.round((palette[1]! + 2 * palette[5]!) / 3);
    palette[14] = Math.round((palette[2]! + 2 * palette[6]!) / 3);
    palette[15] = 255;
  } else {
    palette[8] = (palette[0]! + palette[4]!) >>> 1;
    palette[9] = (palette[1]! + palette[5]!) >>> 1;
    palette[10] = (palette[2]! + palette[6]!) >>> 1;
    palette[11] = 255;

    palette[12] = 0;
    palette[13] = 0;
    palette[14] = 0;
    palette[15] = 0;
  }
}

function decodeBc4Block(
  src: Uint8Array,
  offset: number,
  signed: boolean,
  values: Uint8Array,
): void {
  const a0 = src[offset]!;
  const a1 = src[offset + 1]!;
  const lut = new Uint8Array(8);

  if (signed) {
    const s0 = a0 > 127 ? a0 - 256 : a0;
    const s1 = a1 > 127 ? a1 - 256 : a1;
    const toU8 = (v: number) => Math.max(0, Math.min(255, Math.round(((Math.max(-127, v) / 127) * 0.5 + 0.5) * 255)));
    lut[0] = toU8(s0);
    lut[1] = toU8(s1);
    if (s0 > s1) {
      for (let i = 1; i <= 6; i += 1) {
        lut[i + 1] = toU8(((7 - i) * s0 + i * s1) / 7);
      }
    } else {
      for (let i = 1; i <= 4; i += 1) {
        lut[i + 1] = toU8(((5 - i) * s0 + i * s1) / 5);
      }
      lut[6] = 0;
      lut[7] = 255;
    }
  } else {
    lut[0] = a0;
    lut[1] = a1;
    if (a0 > a1) {
      for (let i = 1; i <= 6; i += 1) {
        lut[i + 1] = Math.round(((7 - i) * a0 + i * a1) / 7);
      }
    } else {
      for (let i = 1; i <= 4; i += 1) {
        lut[i + 1] = Math.round(((5 - i) * a0 + i * a1) / 5);
      }
      lut[6] = 0;
      lut[7] = 255;
    }
  }

  // 48-bit index table = 16 × 3-bit indices (bytes offset+2..offset+7)
  const lo =
    src[offset + 2]! |
    (src[offset + 3]! << 8) |
    (src[offset + 4]! << 16);
  const hi =
    src[offset + 5]! |
    (src[offset + 6]! << 8) |
    (src[offset + 7]! << 16);

  for (let i = 0; i < 8; i += 1) {
    values[i] = lut[(lo >>> (i * 3)) & 7]!;
  }
  for (let i = 0; i < 8; i += 1) {
    values[8 + i] = lut[(hi >>> (i * 3)) & 7]!;
  }
}

export function decodeBc1(src: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  const palette = new Uint8Array(16);

  let blockOffset = 0;
  for (let by = 0; by < blocksY; by += 1) {
    for (let bx = 0; bx < blocksX; bx += 1) {
      if (blockOffset + 8 > src.byteLength) return out;
      decodeBc1ColorBlock(src, blockOffset, palette, true);
      const bits =
        src[blockOffset + 4]! |
        (src[blockOffset + 5]! << 8) |
        (src[blockOffset + 6]! << 16) |
        (src[blockOffset + 7]! << 24);
      blockOffset += 8;

      for (let py = 0; py < 4; py += 1) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px += 1) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const ci = ((bits >>> ((py * 4 + px) * 2)) & 3) * 4;
          const d = (y * width + x) * 4;
          out[d] = palette[ci]!;
          out[d + 1] = palette[ci + 1]!;
          out[d + 2] = palette[ci + 2]!;
          out[d + 3] = palette[ci + 3]!;
        }
      }
    }
  }
  return out;
}

export function decodeBc2(src: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  const palette = new Uint8Array(16);

  let blockOffset = 0;
  for (let by = 0; by < blocksY; by += 1) {
    for (let bx = 0; bx < blocksX; bx += 1) {
      if (blockOffset + 16 > src.byteLength) return out;
      decodeBc1ColorBlock(src, blockOffset + 8, palette, false);
      const bits =
        src[blockOffset + 12]! |
        (src[blockOffset + 13]! << 8) |
        (src[blockOffset + 14]! << 16) |
        (src[blockOffset + 15]! << 24);

      for (let py = 0; py < 4; py += 1) {
        const y = by * 4 + py;
        if (y >= height) continue;
        const alphaRow = src[blockOffset + py * 2]! | (src[blockOffset + py * 2 + 1]! << 8);
        for (let px = 0; px < 4; px += 1) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const ci = ((bits >>> ((py * 4 + px) * 2)) & 3) * 4;
          const a4 = (alphaRow >>> (px * 4)) & 0xf;
          const d = (y * width + x) * 4;
          out[d] = palette[ci]!;
          out[d + 1] = palette[ci + 1]!;
          out[d + 2] = palette[ci + 2]!;
          out[d + 3] = (a4 << 4) | a4;
        }
      }
      blockOffset += 16;
    }
  }
  return out;
}

export function decodeBc3(src: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  const palette = new Uint8Array(16);
  const alphas = new Uint8Array(16);

  let blockOffset = 0;
  for (let by = 0; by < blocksY; by += 1) {
    for (let bx = 0; bx < blocksX; bx += 1) {
      if (blockOffset + 16 > src.byteLength) return out;
      decodeBc4Block(src, blockOffset, false, alphas);
      decodeBc1ColorBlock(src, blockOffset + 8, palette, false);
      const bits =
        src[blockOffset + 12]! |
        (src[blockOffset + 13]! << 8) |
        (src[blockOffset + 14]! << 16) |
        (src[blockOffset + 15]! << 24);
      blockOffset += 16;

      for (let py = 0; py < 4; py += 1) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px += 1) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const idx = py * 4 + px;
          const ci = ((bits >>> (idx * 2)) & 3) * 4;
          const d = (y * width + x) * 4;
          out[d] = palette[ci]!;
          out[d + 1] = palette[ci + 1]!;
          out[d + 2] = palette[ci + 2]!;
          out[d + 3] = alphas[idx]!;
        }
      }
    }
  }
  return out;
}

export function decodeBc4(
  src: Uint8Array,
  width: number,
  height: number,
  signed: boolean,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  const rValues = new Uint8Array(16);

  let blockOffset = 0;
  for (let by = 0; by < blocksY; by += 1) {
    for (let bx = 0; bx < blocksX; bx += 1) {
      if (blockOffset + 8 > src.byteLength) return out;
      decodeBc4Block(src, blockOffset, signed, rValues);
      blockOffset += 8;

      for (let py = 0; py < 4; py += 1) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px += 1) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const v = rValues[py * 4 + px]!;
          const d = (y * width + x) * 4;
          out[d] = v;
          out[d + 1] = v;
          out[d + 2] = v;
          out[d + 3] = 255;
        }
      }
    }
  }
  return out;
}

export function decodeBc5(
  src: Uint8Array,
  width: number,
  height: number,
  signed: boolean,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  const rValues = new Uint8Array(16);
  const gValues = new Uint8Array(16);

  let blockOffset = 0;
  for (let by = 0; by < blocksY; by += 1) {
    for (let bx = 0; bx < blocksX; bx += 1) {
      if (blockOffset + 16 > src.byteLength) return out;
      decodeBc4Block(src, blockOffset, signed, rValues);
      decodeBc4Block(src, blockOffset + 8, signed, gValues);
      blockOffset += 16;

      for (let py = 0; py < 4; py += 1) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px += 1) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const idx = py * 4 + px;
          const d = (y * width + x) * 4;
          out[d] = rValues[idx]!;
          out[d + 1] = gValues[idx]!;
          out[d + 2] = 0;
          out[d + 3] = 255;
        }
      }
    }
  }
  return out;
}

// BC7 (BPTC) block decoder per Microsoft D3D11 / Khronos Data Format Specification.
// Supports all 8 BC7 modes (0..7), 2-subset & 3-subset partition tables, rotation,
// index selection, P-bits, and endpoint unquantization.

const WEIGHT2 = [0, 21, 43, 64] as const;
const WEIGHT3 = [0, 9, 18, 27, 37, 46, 55, 64] as const;
const WEIGHT4 = [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64] as const;

// 64 2-subset partition masks (bit i = subset for texel i, 0 or 1)
const PART2: readonly number[] = [
  0xcccc, 0x8888, 0xeeee, 0xecc8, 0xc880, 0xfeec, 0xfec8, 0xec80,
  0xc800, 0xffec, 0xfe80, 0xe800, 0xffe8, 0xff00, 0xfff0, 0xf000,
  0xf710, 0x008e, 0x7100, 0x08ce, 0x008c, 0x7310, 0x3100, 0x8cce,
  0x088c, 0x3110, 0x6666, 0x366c, 0x17e8, 0x0ff0, 0x718e, 0x399c,
  0xaaaa, 0xf0f0, 0x5a5a, 0x33cc, 0x3c3c, 0x55aa, 0x9696, 0xa55a,
  0x73ce, 0x13c8, 0x324c, 0x3bdc, 0x6996, 0xc33c, 0x9966, 0x0660,
  0x0272, 0x04e4, 0x4e40, 0x2720, 0xc936, 0x936c, 0x39c6, 0x639c,
  0x9336, 0x9cc6, 0x817e, 0xe718, 0xccf0, 0x0fcc, 0x7744, 0xee22,
];

// 64 3-subset partition tables (2 bits per texel, packed into 32-bit unsigned int)
const PART3: readonly number[] = [
  0xaa685050, 0x6a5a5040, 0x5a5a4200, 0x5450a0a8, 0xa5a50000, 0xa0a05050, 0x5555a0a0, 0x5a5a5050,
  0xaa550000, 0xaa555500, 0xaaaa5500, 0x90909090, 0x94949494, 0xa4a4a4a4, 0xa9a59450, 0x2a0a4250,
  0xa5945040, 0x0a425054, 0xa5a5a500, 0x55a0a0a0, 0xa8a85454, 0x6a6a4040, 0xa4a45000, 0x1a1a0500,
  0x0050a4a4, 0xaaa59090, 0x14696914, 0x69691400, 0xa08585a0, 0xaa821414, 0x50a4a450, 0x6a5a0200,
  0xa9a58000, 0x5090a0a8, 0xa8a09050, 0x24242424, 0x00aa5500, 0x24924924, 0x24499224, 0x50a50a50,
  0x500aa550, 0xaaaa4444, 0x66660000, 0xa5a0a5a0, 0x50a050a0, 0x69286928, 0x44aaaa44, 0x66666600,
  0xaa444444, 0x54a854a8, 0x95809580, 0x96969600, 0xa85454a8, 0x80959580, 0xaa141414, 0x96960000,
  0xaaaa1414, 0xa05050a0, 0xa0a5a5a0, 0x96000000, 0x40804080, 0xa9a8a9a8, 0xaaaaaa44, 0x2a4a5254,
];

const ANCHOR2: readonly number[] = [
  15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15,
  15, 2, 8, 2, 2, 8, 8, 15, 2, 8, 2, 2, 8, 8, 2, 2,
  15, 15, 6, 8, 2, 8, 15, 15, 2, 8, 2, 2, 2, 15, 15, 6,
  6, 2, 6, 8, 15, 15, 2, 2, 15, 15, 15, 15, 15, 2, 2, 15,
];

const ANCHOR3_A: readonly number[] = [
  3, 3, 15, 15, 8, 3, 15, 15, 8, 8, 6, 6, 6, 5, 3, 3,
  3, 3, 8, 15, 3, 3, 6, 10, 5, 8, 8, 6, 8, 5, 15, 15,
  8, 15, 3, 5, 6, 10, 8, 15, 15, 3, 15, 5, 15, 15, 15, 15,
  3, 15, 5, 5, 5, 8, 5, 10, 5, 10, 8, 13, 15, 12, 3, 3,
];

const ANCHOR3_B: readonly number[] = [
  15, 8, 8, 3, 15, 15, 3, 8, 15, 15, 15, 15, 15, 15, 15, 8,
  15, 8, 15, 3, 15, 8, 15, 8, 3, 15, 6, 10, 15, 15, 10, 8,
  15, 3, 15, 10, 10, 8, 9, 10, 6, 15, 8, 15, 3, 6, 6, 8,
  15, 3, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 3, 15, 15, 8,
];

interface Bc7ModeSpec {
  readonly ns: number; // subsets: 1, 2, or 3
  readonly pb: number; // partition bits
  readonly rb: number; // rotation bits
  readonly isb: number; // index selection bits
  readonly cb: number; // color bits
  readonly ab: number; // alpha bits
  readonly epb: number; // endpoint p-bits (per endpoint)
  readonly spb: number; // shared p-bits (per subset)
  readonly ib: number; // primary index bits
  readonly ib2: number; // secondary index bits
}

const BC7_MODES: readonly Bc7ModeSpec[] = [
  { ns: 3, pb: 4, rb: 0, isb: 0, cb: 4, ab: 0, epb: 1, spb: 0, ib: 3, ib2: 0 }, // mode 0
  { ns: 2, pb: 6, rb: 0, isb: 0, cb: 6, ab: 0, epb: 0, spb: 1, ib: 3, ib2: 0 }, // mode 1
  { ns: 3, pb: 6, rb: 0, isb: 0, cb: 5, ab: 0, epb: 0, spb: 0, ib: 2, ib2: 0 }, // mode 2
  { ns: 2, pb: 6, rb: 0, isb: 0, cb: 7, ab: 0, epb: 1, spb: 0, ib: 2, ib2: 0 }, // mode 3
  { ns: 1, pb: 0, rb: 2, isb: 1, cb: 5, ab: 6, epb: 0, spb: 0, ib: 2, ib2: 3 }, // mode 4
  { ns: 1, pb: 0, rb: 2, isb: 0, cb: 7, ab: 8, epb: 0, spb: 0, ib: 2, ib2: 2 }, // mode 5
  { ns: 1, pb: 0, rb: 0, isb: 0, cb: 7, ab: 7, epb: 1, spb: 0, ib: 4, ib2: 0 }, // mode 6
  { ns: 2, pb: 6, rb: 0, isb: 0, cb: 5, ab: 5, epb: 1, spb: 0, ib: 2, ib2: 0 }, // mode 7
];

class BitReader128 {
  private bitPos = 0;

  constructor(
    private readonly src: Uint8Array,
    private readonly baseOffset: number,
  ) {}

  read(count: number): number {
    if (count === 0) return 0;
    let value = 0;
    for (let i = 0; i < count; i += 1) {
      const byteIdx = this.baseOffset + (this.bitPos >>> 3);
      const bitIdx = this.bitPos & 7;
      if (((this.src[byteIdx]! >>> bitIdx) & 1) !== 0) {
        value |= 1 << i;
      }
      this.bitPos += 1;
    }
    return value;
  }
}

function unquantize(val: number, bits: number): number {
  const shifted = val << (8 - bits);
  return shifted | (shifted >>> bits);
}

function interpolate(e0: number, e1: number, weight: number): number {
  return ((64 - weight) * e0 + weight * e1 + 32) >>> 6;
}

function getWeight(index: number, bits: number): number {
  if (bits === 2) return WEIGHT2[index]!;
  if (bits === 3) return WEIGHT3[index]!;
  return WEIGHT4[index]!;
}

function decodeBc7Block(src: Uint8Array, offset: number, outRgba: Uint8Array): void {
  const b0 = src[offset]!;
  if (b0 === 0) {
    // Reserved mode -> transparent black
    outRgba.fill(0);
    return;
  }

  let mode = 0;
  while (((b0 >>> mode) & 1) === 0 && mode < 8) {
    mode += 1;
  }
  if (mode >= 8) {
    outRgba.fill(0);
    return;
  }

  const spec = BC7_MODES[mode]!;
  const reader = new BitReader128(src, offset);
  reader.read(mode + 1); // consume mode bits

  const partition = reader.read(spec.pb);
  const rotation = reader.read(spec.rb);
  const indexSel = reader.read(spec.isb);

  const numEndpoints = spec.ns * 2;
  const r = new Int32Array(numEndpoints);
  const g = new Int32Array(numEndpoints);
  const b = new Int32Array(numEndpoints);
  const a = new Int32Array(numEndpoints);

  for (let i = 0; i < numEndpoints; i += 1) r[i] = reader.read(spec.cb);
  for (let i = 0; i < numEndpoints; i += 1) g[i] = reader.read(spec.cb);
  for (let i = 0; i < numEndpoints; i += 1) b[i] = reader.read(spec.cb);
  if (spec.ab > 0) {
    for (let i = 0; i < numEndpoints; i += 1) a[i] = reader.read(spec.ab);
  } else {
    a.fill(255);
  }

  let cBits = spec.cb;
  let aBits = spec.ab;

  if (spec.epb > 0) {
    for (let i = 0; i < numEndpoints; i += 1) {
      const p = reader.read(1);
      r[i] = (r[i]! << 1) | p;
      g[i] = (g[i]! << 1) | p;
      b[i] = (b[i]! << 1) | p;
      if (spec.ab > 0) a[i] = (a[i]! << 1) | p;
    }
    cBits += 1;
    if (spec.ab > 0) aBits += 1;
  } else if (spec.spb > 0) {
    for (let s = 0; s < spec.ns; s += 1) {
      const p = reader.read(1);
      for (let k = 0; k < 2; k += 1) {
        const i = s * 2 + k;
        r[i] = (r[i]! << 1) | p;
        g[i] = (g[i]! << 1) | p;
        b[i] = (b[i]! << 1) | p;
      }
    }
    cBits += 1;
  }

  for (let i = 0; i < numEndpoints; i += 1) {
    r[i] = unquantize(r[i]!, cBits);
    g[i] = unquantize(g[i]!, cBits);
    b[i] = unquantize(b[i]!, cBits);
    if (aBits > 0) {
      a[i] = unquantize(a[i]!, aBits);
    }
  }

  const idx1 = new Uint8Array(16);
  const idx2 = new Uint8Array(16);

  const isAnchor = (texel: number): boolean => {
    if (texel === 0) return true;
    if (spec.ns === 2) return texel === ANCHOR2[partition]!;
    if (spec.ns === 3) {
      return texel === ANCHOR3_A[partition]! || texel === ANCHOR3_B[partition]!;
    }
    return false;
  };

  for (let i = 0; i < 16; i += 1) {
    const bits = isAnchor(i) ? spec.ib - 1 : spec.ib;
    idx1[i] = reader.read(bits);
  }
  if (spec.ib2 > 0) {
    for (let i = 0; i < 16; i += 1) {
      const bits = i === 0 ? spec.ib2 - 1 : spec.ib2;
      idx2[i] = reader.read(bits);
    }
  }

  for (let i = 0; i < 16; i += 1) {
    let subset = 0;
    if (spec.ns === 2) {
      subset = (PART2[partition]! >>> i) & 1;
    } else if (spec.ns === 3) {
      subset = (PART3[partition]! >>> (i * 2)) & 3;
    }
    const e0 = subset * 2;
    const e1 = e0 + 1;

    let cw: number;
    let aw: number;
    if (spec.ib2 === 0) {
      cw = getWeight(idx1[i]!, spec.ib);
      aw = cw;
    } else if (indexSel === 0) {
      cw = getWeight(idx1[i]!, spec.ib);
      aw = getWeight(idx2[i]!, spec.ib2);
    } else {
      cw = getWeight(idx2[i]!, spec.ib2);
      aw = getWeight(idx1[i]!, spec.ib);
    }

    let cr = interpolate(r[e0]!, r[e1]!, cw);
    let cg = interpolate(g[e0]!, g[e1]!, cw);
    let cb = interpolate(b[e0]!, b[e1]!, cw);
    let ca = spec.ab > 0 ? interpolate(a[e0]!, a[e1]!, aw) : 255;

    if (rotation === 1) {
      const tmp = ca; ca = cr; cr = tmp;
    } else if (rotation === 2) {
      const tmp = ca; ca = cg; cg = tmp;
    } else if (rotation === 3) {
      const tmp = ca; ca = cb; cb = tmp;
    }

    const o = i * 4;
    outRgba[o] = cr;
    outRgba[o + 1] = cg;
    outRgba[o + 2] = cb;
    outRgba[o + 3] = ca;
  }
}

export function decodeBc7(src: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  const blockRgba = new Uint8Array(64);

  let blockOffset = 0;
  for (let by = 0; by < blocksY; by += 1) {
    for (let bx = 0; bx < blocksX; bx += 1) {
      if (blockOffset + 16 > src.byteLength) return out;
      decodeBc7Block(src, blockOffset, blockRgba);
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

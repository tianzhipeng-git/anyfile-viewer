import { inflateSync } from "node:zlib";

/** Node-only decoder for non-interlaced PNGs (gray/RGB/indexed ± alpha/tRNS, 1/2/4/8/16-bit) to RGBA8. */
export interface DecodedPng {
  readonly width: number;
  readonly height: number;
  readonly bitDepth: number;
  readonly hasAlpha: boolean;
  readonly rgba: Uint8ClampedArray;
}

const VALID_DEPTHS: Readonly<Record<number, readonly number[]>> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a: number, b: number, c: number) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function readSubByteSample(line: Uint8Array, index: number, bitDepth: number): number {
  const bitOffset = index * bitDepth;
  const shift = 8 - bitDepth - (bitOffset & 7);
  return (line[bitOffset >> 3] >> shift) & ((1 << bitDepth) - 1);
}

export function decodePng(png: Uint8Array): DecodedPng {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let plte: Uint8Array | undefined;
  let trns: Uint8Array | undefined;
  const idat: Uint8Array[] = [];
  for (let at = 8; at + 12 <= png.length;) {
    const length = view.getUint32(at);
    if (at + 12 + length > png.length) throw new Error("PNG chunk extends past end of file.");
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const data = png.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      if (length < 13) throw new Error("PNG IHDR chunk is truncated.");
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      bitDepth = data[8];
      colorType = data[9];
      if (data[12] !== 0) throw new Error("Interlaced PNG output is not supported.");
    } else if (type === "PLTE") plte = data;
    else if (type === "tRNS") trns = data;
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    at += 12 + length;
  }
  const channels = CHANNELS[colorType];
  const depths = VALID_DEPTHS[colorType];
  if (!channels || !depths?.includes(bitDepth) || width === 0 || height === 0) {
    throw new Error(`Unsupported PNG layout (color type ${colorType}, ${bitDepth}-bit).`);
  }
  if (colorType === 3 && (!plte || plte.length === 0 || plte.length % 3 !== 0)) {
    throw new Error("Indexed PNG is missing a valid PLTE chunk.");
  }

  const raw = inflateSync(Buffer.concat(idat));
  const bitsPerPixel = channels * bitDepth;
  const bytesPerPixel = Math.max(1, bitsPerPixel >> 3);
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  if (raw.length < (stride + 1) * height) throw new Error("PNG pixel data is truncated.");

  const trnsView = trns ? new DataView(trns.buffer, trns.byteOffset, trns.byteLength) : undefined;
  const grayKey = colorType === 0 && trnsView && trns!.length >= 2 ? trnsView.getUint16(0) : undefined;
  const rgbKey = colorType === 2 && trnsView && trns!.length >= 6
    ? [trnsView.getUint16(0), trnsView.getUint16(2), trnsView.getUint16(4)] as const
    : undefined;
  const maxSubByte = (1 << bitDepth) - 1;

  const rgba = new Uint8ClampedArray(width * height * 4);
  let previous = new Uint8Array(stride);
  let current = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const left = x >= bytesPerPixel ? current[x - bytesPerPixel] : 0;
      const up = previous[x];
      const upLeft = x >= bytesPerPixel ? previous[x - bytesPerPixel] : 0;
      const predictor = filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : filter === 4 ? paeth(left, up, upLeft) : 0;
      current[x] = (line[x] + predictor) & 0xff;
    }

    for (let x = 0; x < width; x++) {
      const out = (y * width + x) * 4;
      if (colorType === 3) {
        const index = bitDepth < 8 ? readSubByteSample(current, x, bitDepth) : current[x];
        const palOffset = index * 3;
        if (palOffset + 2 >= plte!.length) throw new Error(`PNG palette index ${index} out of range.`);
        rgba[out] = plte![palOffset];
        rgba[out + 1] = plte![palOffset + 1];
        rgba[out + 2] = plte![palOffset + 2];
        rgba[out + 3] = trns && index < trns.length ? trns[index] : 255;
      } else if (colorType === 0 && bitDepth < 8) {
        const rawSample = readSubByteSample(current, x, bitDepth);
        const gray = Math.round((rawSample * 255) / maxSubByte);
        rgba[out] = gray;
        rgba[out + 1] = gray;
        rgba[out + 2] = gray;
        rgba[out + 3] = grayKey !== undefined && rawSample === grayKey ? 0 : 255;
      } else {
        const step = bitDepth >> 3;
        const sample8 = (channel: number) => current[(x * channels + channel) * step];
        const sampleRaw = (channel: number) => {
          const offset = (x * channels + channel) * step;
          return step === 2 ? (current[offset] << 8) | current[offset + 1] : current[offset];
        };
        const gray = channels <= 2;
        rgba[out] = sample8(0);
        rgba[out + 1] = gray ? sample8(0) : sample8(1);
        rgba[out + 2] = gray ? sample8(0) : sample8(2);
        if (channels === 2) rgba[out + 3] = sample8(1);
        else if (channels === 4) rgba[out + 3] = sample8(3);
        else if (grayKey !== undefined && sampleRaw(0) === grayKey) rgba[out + 3] = 0;
        else if (rgbKey && sampleRaw(0) === rgbKey[0] && sampleRaw(1) === rgbKey[1] && sampleRaw(2) === rgbKey[2]) rgba[out + 3] = 0;
        else rgba[out + 3] = 255;
      }
    }
    [previous, current] = [current, previous];
  }

  const hasAlpha = channels === 2 || channels === 4
    || (colorType === 3 && Boolean(trns?.some((alpha) => alpha < 255)))
    || grayKey !== undefined
    || rgbKey !== undefined;
  return { width, height, bitDepth, hasAlpha, rgba };
}

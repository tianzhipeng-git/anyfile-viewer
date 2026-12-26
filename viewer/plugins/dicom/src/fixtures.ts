// Synthetic, non-patient test data. Also used to create manual acceptance samples.
import jpeg from "jpeg-js";

export interface FixtureOptions {
  syntax?: string; pixels?: number[]; bits?: number; stored?: number; highBit?: number;
  signed?: boolean; photometric?: string; samples?: number; planar?: number;
  width?: number; height?: number; frames?: number; slope?: number; intercept?: number;
  center?: number; window?: number; voi?: string; padding?: number; lut?: boolean;
  extra?: [group: number, tag: number, vr: string, value: string][];
  encapsulatedFrames?: Uint8Array[];
  withBot?: boolean;
  fragmentSize?: number;
}

function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function makeItem(tag: number, body: Uint8Array): Uint8Array {
  const paddedLen = body.length + (body.length % 2);
  const out = new Uint8Array(8 + paddedLen);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0xfffe, true);
  view.setUint16(2, tag, true);
  view.setUint32(4, paddedLen, true);
  out.set(body, 8);
  return out;
}

export function encapsulateFrames(
  frames: Uint8Array[],
  options: { withBot?: boolean; fragmentSize?: number } = {},
): Uint8Array {
  const frameChunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let relOffset = 0;

  for (const frame of frames) {
    offsets.push(relOffset);
    const chunkSize = options.fragmentSize && options.fragmentSize > 0 ? options.fragmentSize : frame.length;
    for (let pos = 0; pos < frame.length; pos += chunkSize) {
      const item = makeItem(0xe000, frame.subarray(pos, Math.min(frame.length, pos + chunkSize)));
      frameChunks.push(item);
      relOffset += item.length;
    }
  }

  let botBody = new Uint8Array(0);
  if (options.withBot) {
    botBody = new Uint8Array(offsets.length * 4);
    const view = new DataView(botBody.buffer);
    offsets.forEach((off, i) => view.setUint32(i * 4, off, true));
  }

  const botItem = makeItem(0xe000, botBody);
  const delim = makeItem(0xe0dd, new Uint8Array(0));
  return concatBytes([botItem, ...frameChunks, delim]);
}

function encodePackBits(plane: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < plane.length) {
    // Check for run of >= 3 identical bytes
    let run = 1;
    while (i + run < plane.length && run < 128 && plane[i + run] === plane[i]) run++;
    if (run >= 3) {
      out.push(257 - run, plane[i]);
      i += run;
    } else {
      const start = i;
      let len = 0;
      while (i < plane.length && len < 128) {
        let nextRun = 1;
        while (i + nextRun < plane.length && nextRun < 3 && plane[i + nextRun] === plane[i]) nextRun++;
        if (nextRun >= 3 && len > 0) break;
        i++;
        len++;
      }
      out.push(len - 1);
      for (let j = 0; j < len; j++) out.push(plane[start + j]);
    }
  }
  if (out.length % 2 === 1) out.push(0);
  return Uint8Array.from(out);
}

export function encodeRleFrame(
  pixels: number[],
  width: number,
  height: number,
  samples: number,
  bits: number,
): Uint8Array {
  const count = width * height;
  const planes: Uint8Array[] = [];
  if (samples === 1 && bits === 8) {
    planes.push(Uint8Array.from(pixels.slice(0, count), (v) => v & 0xff));
  } else if (samples === 1 && bits === 16) {
    const hi = new Uint8Array(count);
    const lo = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      const v = pixels[i] & 0xffff;
      hi[i] = (v >>> 8) & 0xff;
      lo[i] = v & 0xff;
    }
    planes.push(hi, lo);
  } else if (samples === 3 && bits === 8) {
    for (let c = 0; c < 3; c++) {
      const plane = new Uint8Array(count);
      for (let i = 0; i < count; i++) plane[i] = pixels[i * 3 + c] & 0xff;
      planes.push(plane);
    }
  } else {
    throw new Error("Unsupported RLE fixture format.");
  }

  const encodedPlanes = planes.map(encodePackBits);
  const header = new Uint8Array(64);
  const view = new DataView(header.buffer);
  view.setUint32(0, encodedPlanes.length, true);
  let offset = 64;
  for (let i = 0; i < encodedPlanes.length; i++) {
    view.setUint32((i + 1) * 4, offset, true);
    offset += encodedPlanes[i].length;
  }
  return concatBytes([header, ...encodedPlanes]);
}

/**
 * Encodes a valid ITU-T T.81 Annex H (SOF3) JPEG Lossless bitstream for testing.
 * Uses a complete canonical Huffman table covering all 17 categories (0..16).
 */
export function encodeJpegLosslessFrame(
  pixels: number[],
  width: number,
  height: number,
  samples: number,
  precision: number,
  options: { ss?: number; pt?: number; restartInterval?: number } = {},
): Uint8Array {
  const ss = options.ss ?? 1;
  const pt = options.pt ?? 0;
  const restartInterval = options.restartInterval ?? 0;

  // Canonical Huffman table: 15 symbols of length 4 (codes 0..14), 2 symbols of length 5 (codes 30, 31)
  const counts = new Uint8Array(16);
  counts[3] = 15; // length 4 -> symbols 0..14
  counts[4] = 2;  // length 5 -> symbols 15, 16
  const symbols = Uint8Array.from({ length: 17 }, (_, i) => i);
  const codeBits = (sym: number): [code: number, len: number] => (sym < 15 ? [sym, 4] : [30 + (sym - 15), 5]);

  const segments: Uint8Array[] = [Uint8Array.from([0xff, 0xd8])]; // SOI

  // DHT segment
  const dht = new Uint8Array(2 + 2 + 1 + 16 + 17);
  dht.set([0xff, 0xc4, 0, 36, 0], 0);
  dht.set(counts, 5);
  dht.set(symbols, 21);
  segments.push(dht);

  // DRI segment (optional)
  if (restartInterval > 0) {
    segments.push(Uint8Array.from([0xff, 0xdd, 0, 4, (restartInterval >>> 8) & 0xff, restartInterval & 0xff]));
  }

  // SOF3 segment
  const sofLen = 8 + samples * 3;
  const sof = new Uint8Array(2 + sofLen);
  const sofView = new DataView(sof.buffer);
  sof[0] = 0xff; sof[1] = 0xc3;
  sofView.setUint16(2, sofLen, false);
  sof[4] = precision;
  sofView.setUint16(5, height, false);
  sofView.setUint16(7, width, false);
  sof[9] = samples;
  for (let c = 0; c < samples; c++) {
    sof[10 + c * 3] = c + 1;
    sof[11 + c * 3] = 0x11;
    sof[12 + c * 3] = 0;
  }
  segments.push(sof);

  // SOS segment
  const sosLen = 6 + samples * 2;
  const sos = new Uint8Array(2 + sosLen);
  const sosView = new DataView(sos.buffer);
  sos[0] = 0xff; sos[1] = 0xda;
  sosView.setUint16(2, sosLen, false);
  sos[4] = samples;
  for (let c = 0; c < samples; c++) {
    sos[5 + c * 2] = c + 1;
    sos[6 + c * 2] = 0;
  }
  sos[5 + samples * 2] = ss;
  sos[6 + samples * 2] = 0;
  sos[7 + samples * 2] = pt & 0x0f;
  segments.push(sos);

  // Entropy-coded scan data
  const scanOut: number[] = [];
  let bitBuf = 0;
  let bitCount = 0;
  const writeBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bitBuf = (bitBuf << 1) | ((val >>> i) & 1);
      bitCount++;
      if (bitCount === 8) {
        scanOut.push(bitBuf);
        if (bitBuf === 0xff) scanOut.push(0x00);
        bitBuf = 0;
        bitCount = 0;
      }
    }
  };
  const flushBits = () => {
    if (bitCount > 0) {
      const padded = ((bitBuf << (8 - bitCount)) | ((1 << (8 - bitCount)) - 1)) & 0xff;
      scanOut.push(padded);
      if (padded === 0xff) scanOut.push(0x00);
      bitBuf = 0;
      bitCount = 0;
    }
  };

  const count = width * height;
  const planes = Array.from({ length: samples }, () => new Uint16Array(count));
  const mask = (1 << precision) - 1;
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < samples; c++) {
      planes[c][i] = ((pixels[i * samples + c] & mask) >>> pt) & 0xffff;
    }
  }

  const defaultPred = 1 << (precision - pt - 1);
  let restartPixelIndex = 0;
  let rstNum = 0;

  for (let idx = 0; idx < count; idx++) {
    if (restartInterval > 0 && idx > 0 && idx % restartInterval === 0) {
      flushBits();
      scanOut.push(0xff, 0xd0 + (rstNum++ & 7));
      restartPixelIndex = 0;
    }
    const x = idx % width;
    for (let c = 0; c < samples; c++) {
      const plane = planes[c];
      let pred: number;
      if (restartPixelIndex === 0) {
        pred = defaultPred;
      } else if (restartPixelIndex < width) {
        pred = plane[idx - 1];
      } else if (x === 0) {
        pred = plane[idx - width];
      } else {
        const ra = plane[idx - 1], rb = plane[idx - width], rc = plane[idx - width - 1];
        pred = ss === 1 ? ra : ss === 2 ? rb : ss === 3 ? rc : ss === 4 ? ra + rb - rc
          : ss === 5 ? ra + ((rb - rc) >> 1) : ss === 6 ? rb + ((ra - rc) >> 1) : (ra + rb) >> 1;
      }
      let diff = (plane[idx] - pred) & 0xffff;
      if (diff > 32768) diff -= 65536;
      if (diff === 0) {
        const [code, len] = codeBits(0);
        writeBits(code, len);
      } else if (diff === 32768 || diff === -32768) {
        const [code, len] = codeBits(16);
        writeBits(code, len);
      } else {
        const abs = Math.abs(diff);
        const ssss = 32 - Math.clz32(abs);
        const [code, len] = codeBits(ssss);
        writeBits(code, len);
        writeBits(diff > 0 ? diff : diff + ((1 << ssss) - 1), ssss);
      }
    }
    restartPixelIndex++;
  }
  flushBits();
  segments.push(Uint8Array.from(scanOut), Uint8Array.from([0xff, 0xd9])); // EOI
  return concatBytes(segments);
}

export function encodeJpegBaselineFrame(
  rgbOrGray: number[],
  width: number,
  height: number,
  samples: 1 | 3,
  quality = 95,
): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    if (samples === 1) {
      const v = rgbOrGray[i] & 0xff;
      rgba[i * 4] = v; rgba[i * 4 + 1] = v; rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255;
    } else {
      rgba[i * 4] = rgbOrGray[i * 3] & 0xff;
      rgba[i * 4 + 1] = rgbOrGray[i * 3 + 1] & 0xff;
      rgba[i * 4 + 2] = rgbOrGray[i * 3 + 2] & 0xff;
      rgba[i * 4 + 3] = 255;
    }
  }
  const encoded = jpeg.encode({ data: rgba, width, height }, quality);
  return new Uint8Array(encoded.data.buffer, encoded.data.byteOffset, encoded.data.byteLength);
}

export function dicomFixture(options: FixtureOptions = {}) {
  const syntax = options.syntax ?? "1.2.840.10008.1.2.1";
  const little = syntax !== "1.2.840.10008.1.2.2";
  const implicit = syntax === "1.2.840.10008.1.2";
  const bits = options.bits ?? 16;
  const chunks: Uint8Array[] = [];
  const element = (group: number, tag: number, vr: string, value: string | number[] | Uint8Array, meta = false) => {
    const le = meta || little;
    let body: Uint8Array;
    if (typeof value === "string") {
      body = new TextEncoder().encode(value + (value.length % 2 ? (vr === "UI" ? "\0" : " ") : ""));
    } else if (value instanceof Uint8Array) body = value;
    else {
      body = new Uint8Array(value.length * 2);
      value.forEach((v, i) => new DataView(body.buffer).setUint16(i * 2, v, le));
    }
    const long = ["OW", "OB", "SQ"].includes(vr);
    const imp = !meta && implicit;
    const header = new Uint8Array(imp ? 8 : long ? 12 : 8);
    const view = new DataView(header.buffer);
    view.setUint16(0, group, le); view.setUint16(2, tag, le);
    if (imp) view.setUint32(4, body.length, le);
    else {
      header.set(new TextEncoder().encode(vr), 4);
      if (long) view.setUint32(8, body.length, le);
      else view.setUint16(6, body.length, le);
    }
    chunks.push(header, body);
  };
  const prefix = new Uint8Array(132); prefix.set([68, 73, 67, 77], 128); chunks.push(prefix);
  const sop = "1.2.840.10008.5.1.4.1.1.7";
  element(2, 2, "UI", sop, true);
  element(2, 0x10, "UI", syntax, true);
  element(8, 0x16, "UI", sop);
  element(8, 0x20, "DA", "20261004");
  element(8, 0x60, "CS", "OT");
  for (const [group, tag, vr, value] of options.extra ?? []) element(group, tag, vr, value);
  element(0x28, 2, "US", [options.samples ?? 1]);
  element(0x28, 4, "CS", options.photometric ?? "MONOCHROME2");
  if (options.planar !== undefined) element(0x28, 6, "US", [options.planar]);
  element(0x28, 8, "IS", String(options.frames ?? 1));
  element(0x28, 0x10, "US", [options.height ?? 2]);
  element(0x28, 0x11, "US", [options.width ?? 2]);
  element(0x28, 0x100, "US", [bits]);
  element(0x28, 0x101, "US", [options.stored ?? bits]);
  element(0x28, 0x102, "US", [options.highBit ?? (options.stored ?? bits) - 1]);
  element(0x28, 0x103, "US", [options.signed ? 1 : 0]);
  if (options.padding !== undefined) element(0x28, 0x120, options.signed ? "SS" : "US", [options.padding]);
  if (options.center !== undefined) element(0x28, 0x1050, "DS", String(options.center));
  if (options.window !== undefined) element(0x28, 0x1051, "DS", String(options.window));
  if (options.intercept !== undefined) element(0x28, 0x1052, "DS", String(options.intercept));
  if (options.slope !== undefined) element(0x28, 0x1053, "DS", String(options.slope));
  if (options.voi) element(0x28, 0x1056, "CS", options.voi);
  if (options.lut) element(0x28, 0x3000, "SQ", new Uint8Array());
  if (options.encapsulatedFrames) {
    const pxHeader = new Uint8Array(12);
    const view = new DataView(pxHeader.buffer);
    view.setUint16(0, 0x7fe0, true);
    view.setUint16(2, 0x0010, true);
    pxHeader.set([0x4f, 0x42], 4); // OB
    view.setUint32(8, 0xffffffff, true);
    chunks.push(pxHeader, encapsulateFrames(options.encapsulatedFrames, { withBot: options.withBot, fragmentSize: options.fragmentSize }));
  } else {
    const values = options.pixels ?? [0, 100, 200, 300];
    const pixels = bits === 8 ? Uint8Array.from(values) : new Uint8Array(values.length * 2);
    if (bits !== 8) values.forEach((v, i) => new DataView(pixels.buffer).setUint16(i * 2, v, little));
    element(0x7fe0, 0x10, bits === 8 ? "OB" : "OW", pixels);
  }
  return concatBytes(chunks);
}

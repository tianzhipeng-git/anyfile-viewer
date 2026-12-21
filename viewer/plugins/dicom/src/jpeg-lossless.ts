import { ViewerError } from "@anyfile/viewer-protocol";
import { MAX_FRAME_PIXELS } from "./types";

const invalid = (detail = "Invalid DICOM JPEG Lossless pixel data.") => new ViewerError("invalid-file", detail);
const limit = () => new ViewerError("resource-limit", "DICOM frame exceeds pixel limit.");

interface HuffmanTable {
  readonly minCode: Int32Array;
  readonly maxCode: Int32Array;
  readonly valPtr: Int32Array;
  readonly values: Uint8Array;
}

interface Sof3Frame {
  readonly precision: number;
  readonly width: number;
  readonly height: number;
  readonly components: readonly { readonly id: number }[];
}

function buildHuffmanTable(counts: Uint8Array, values: Uint8Array): HuffmanTable {
  const minCode = new Int32Array(17);
  const maxCode = new Int32Array(17).fill(-1);
  const valPtr = new Int32Array(17);
  let code = 0;
  let index = 0;
  for (let len = 1; len <= 16; len++) {
    const count = counts[len - 1];
    if (count > 0) {
      valPtr[len] = index;
      minCode[len] = code;
      code += count - 1;
      maxCode[len] = code;
      index += count;
      code++;
    }
    code <<= 1;
  }
  return { minCode, maxCode, valPtr, values };
}

class BitReader {
  private pos: number;
  private bitBuf = 0;
  private bitCount = 0;

  constructor(private readonly data: Uint8Array, startOffset: number) {
    this.pos = startOffset;
  }

  get offset(): number {
    return this.pos;
  }

  private fillBit(): number {
    if (this.bitCount === 0) {
      if (this.pos >= this.data.length) throw invalid("Unexpected end of JPEG Lossless bitstream.");
      const byte = this.data[this.pos++];
      if (byte === 0xff) {
        if (this.pos >= this.data.length) throw invalid("Truncated marker in JPEG Lossless bitstream.");
        const next = this.data[this.pos++];
        if (next !== 0x00) {
          throw invalid(`Unexpected JPEG marker 0xFF${next.toString(16).padStart(2, "0")} in scan.`);
        }
      }
      this.bitBuf = byte;
      this.bitCount = 8;
    }
    this.bitCount--;
    return (this.bitBuf >>> this.bitCount) & 1;
  }

  decodeHuffman(table: HuffmanTable): number {
    let code = 0;
    for (let len = 1; len <= 16; len++) {
      code = (code << 1) | this.fillBit();
      if (code <= table.maxCode[len]) {
        const idx = table.valPtr[len] + (code - table.minCode[len]);
        if (idx < 0 || idx >= table.values.length) throw invalid("Invalid Huffman code.");
        return table.values[idx];
      }
    }
    throw invalid("Invalid Huffman code in JPEG Lossless scan.");
  }

  readBits(count: number): number {
    let value = 0;
    for (let i = 0; i < count; i++) {
      value = (value << 1) | this.fillBit();
    }
    return value;
  }

  consumeRestartMarker(): void {
    this.bitBuf = 0;
    this.bitCount = 0;
    while (this.pos < this.data.length && this.data[this.pos] === 0xff) {
      if (this.pos + 1 < this.data.length && this.data[this.pos + 1] === 0xff) {
        this.pos++;
        continue;
      }
      break;
    }
    if (this.pos + 1 >= this.data.length || this.data[this.pos] !== 0xff) {
      throw invalid("Missing JPEG restart marker.");
    }
    const marker = this.data[this.pos + 1];
    if (marker < 0xd0 || marker > 0xd7) {
      throw invalid("Invalid JPEG restart marker.");
    }
    this.pos += 2;
  }

  alignToNextMarker(): number {
    this.bitBuf = 0;
    this.bitCount = 0;
    return this.pos;
  }
}

function predict(ss: number, ra: number, rb: number, rc: number): number {
  switch (ss) {
    case 1: return ra;
    case 2: return rb;
    case 3: return rc;
    case 4: return ra + rb - rc;
    case 5: return ra + ((rb - rc) >> 1);
    case 6: return rb + ((ra - rc) >> 1);
    case 7: return (ra + rb) >> 1;
    default: throw invalid(`Unsupported JPEG Lossless predictor selection value ${ss}.`);
  }
}

function decodeDiff(reader: BitReader, table: HuffmanTable): number {
  const ssss = reader.decodeHuffman(table);
  if (ssss === 0) return 0;
  if (ssss === 16) return 32768;
  if (ssss > 16) throw invalid(`Invalid JPEG Lossless category ${ssss}.`);
  const bits = reader.readBits(ssss);
  return bits < (1 << (ssss - 1)) ? bits - ((1 << ssss) - 1) : bits;
}

/**
 * Decodes a JPEG Lossless (ITU-T T.81 Annex H, SOF3) frame for DICOM Transfer Syntaxes
 * 1.2.840.10008.1.2.4.57 and 1.2.840.10008.1.2.4.70 into little-endian (16-bit) or
 * interleaved (8-bit) pixel bytes.
 */
export function decodeJpegLossless(
  data: Uint8Array,
  expectedWidth: number,
  expectedHeight: number,
  expectedSamples: number,
  bitsAllocated: number,
): Uint8Array {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) {
    throw invalid("Missing JPEG SOI marker.");
  }

  const huffmanTables: (HuffmanTable | undefined)[] = [undefined, undefined, undefined, undefined];
  let frame: Sof3Frame | undefined;
  let restartInterval = 0;
  let pos = 2;
  let planes: Uint16Array[] | undefined;
  let decodedComponents = 0;

  while (pos < data.length) {
    while (pos < data.length && data[pos] !== 0xff) pos++;
    while (pos < data.length && data[pos] === 0xff) pos++;
    if (pos >= data.length) break;
    const marker = data[pos++];

    if (marker === 0xd9) break; // EOI
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;

    if (pos + 2 > data.length) throw invalid("Truncated JPEG marker segment.");
    const segLen = (data[pos] << 8) | data[pos + 1];
    if (segLen < 2 || pos + segLen > data.length) throw invalid("Invalid JPEG marker length.");
    const segStart = pos + 2;
    const segEnd = pos + segLen;
    pos = segEnd;

    if (marker === 0xc4) {
      // DHT: Define Huffman Table(s)
      let p = segStart;
      while (p < segEnd) {
        if (p + 17 > segEnd) throw invalid("Truncated DHT segment.");
        const tcTh = data[p++];
        const tableClass = tcTh >>> 4;
        const tableId = tcTh & 0x0f;
        if (tableId > 3) throw invalid("Invalid Huffman table ID.");
        const counts = data.subarray(p, p + 16);
        p += 16;
        let total = 0;
        for (let i = 0; i < 16; i++) total += counts[i];
        if (p + total > segEnd) throw invalid("Truncated Huffman symbol table.");
        const values = data.subarray(p, p + total);
        p += total;
        if (tableClass === 0) {
          huffmanTables[tableId] = buildHuffmanTable(counts, values);
        }
      }
    } else if (marker === 0xdd) {
      if (segLen !== 4) throw invalid("Invalid DRI segment length.");
      restartInterval = (data[segStart] << 8) | data[segStart + 1];
    } else if (marker === 0xc3) {
      // SOF3: Lossless (Sequential), Huffman coding
      if (segEnd - segStart < 6) throw invalid("Truncated SOF3 segment.");
      const precision = data[segStart];
      const height = (data[segStart + 1] << 8) | data[segStart + 2];
      const width = (data[segStart + 3] << 8) | data[segStart + 4];
      const nf = data[segStart + 5];
      if (precision < 2 || precision > 16 || precision > bitsAllocated) {
        throw invalid(`Unsupported JPEG Lossless precision ${precision}.`);
      }
      if (width !== expectedWidth || height !== expectedHeight || nf !== expectedSamples) {
        throw invalid("JPEG Lossless frame dimensions or component count do not match DICOM header.");
      }
      if (width * height > MAX_FRAME_PIXELS) throw limit();
      if (segStart + 6 + nf * 3 > segEnd) throw invalid("Truncated SOF3 component specification.");
      const components: { id: number }[] = [];
      for (let i = 0; i < nf; i++) {
        const compOff = segStart + 6 + i * 3;
        components.push({ id: data[compOff] });
      }
      frame = { precision, width, height, components };
      planes = Array.from({ length: nf }, () => new Uint16Array(width * height));
    } else if ((marker >= 0xc0 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      throw invalid(`Unsupported JPEG SOF marker 0xFF${marker.toString(16)} for lossless transfer syntax.`);
    } else if (marker === 0xda) {
      // SOS: Start of Scan
      if (!frame || !planes) throw invalid("SOS marker encountered before SOF3.");
      if (segEnd - segStart < 4) throw invalid("Truncated SOS segment.");
      const ns = data[segStart];
      if (ns < 1 || ns > frame.components.length || segStart + 1 + ns * 2 + 3 !== segEnd) {
        throw invalid("Invalid SOS component specification.");
      }
      const scanComponents: { compIdx: number; table: HuffmanTable }[] = [];
      for (let i = 0; i < ns; i++) {
        const cs = data[segStart + 1 + i * 2];
        const td = data[segStart + 2 + i * 2] >>> 4;
        const compIdx = frame.components.findIndex((c) => c.id === cs);
        const table = huffmanTables[td];
        if (compIdx < 0 || !table) throw invalid("SOS references unknown component or Huffman table.");
        scanComponents.push({ compIdx, table });
      }
      const ss = data[segStart + 1 + ns * 2];
      const pt = data[segStart + 3 + ns * 2] & 0x0f;
      if (ss < 1 || ss > 7 || pt >= frame.precision) {
        throw invalid("Invalid JPEG Lossless predictor or point transform.");
      }

      const reader = new BitReader(data, pos);
      const { width, height, precision } = frame;
      const defaultPred = 1 << (precision - pt - 1);
      const pixels = width * height;
      let restartPixelIndex = 0;

      for (let idx = 0; idx < pixels; idx++) {
        if (restartInterval > 0 && idx > 0 && idx % restartInterval === 0) {
          reader.consumeRestartMarker();
          restartPixelIndex = 0;
        }
        const x = idx % width;
        for (let s = 0; s < scanComponents.length; s++) {
          const { compIdx, table } = scanComponents[s];
          const plane = planes[compIdx];
          let pred: number;
          if (restartPixelIndex === 0) {
            pred = defaultPred;
          } else if (restartPixelIndex < width) {
            pred = plane[idx - 1];
          } else if (x === 0) {
            pred = plane[idx - width];
          } else {
            pred = predict(ss, plane[idx - 1], plane[idx - width], plane[idx - width - 1]);
          }
          const diff = decodeDiff(reader, table);
          plane[idx] = (pred + diff) & 0xffff;
        }
        restartPixelIndex++;
      }

      if (pt > 0) {
        for (let s = 0; s < scanComponents.length; s++) {
          const plane = planes[scanComponents[s].compIdx];
          for (let i = 0; i < pixels; i++) {
            plane[i] = (plane[i] << pt) & 0xffff;
          }
        }
      }
      decodedComponents += ns;
      pos = reader.alignToNextMarker();
    }
  }

  if (!frame || !planes || decodedComponents < frame.components.length) {
    throw invalid("Incomplete JPEG Lossless frame.");
  }

  const pixels = frame.width * frame.height;
  if (expectedSamples === 1 && bitsAllocated === 8) {
    const out = new Uint8Array(pixels);
    const src = planes[0];
    for (let i = 0; i < pixels; i++) out[i] = src[i] & 0xff;
    return out;
  }
  if (expectedSamples === 1 && bitsAllocated === 16) {
    const out = new Uint8Array(pixels * 2);
    const view = new DataView(out.buffer);
    const src = planes[0];
    for (let i = 0; i < pixels; i++) view.setUint16(i * 2, src[i], true);
    return out;
  }
  if (expectedSamples === 3 && bitsAllocated === 8) {
    const out = new Uint8Array(pixels * 3);
    const p0 = planes[0];
    const p1 = planes[1];
    const p2 = planes[2];
    for (let i = 0; i < pixels; i++) {
      const dst = i * 3;
      out[dst] = p0[i] & 0xff;
      out[dst + 1] = p1[i] & 0xff;
      out[dst + 2] = p2[i] & 0xff;
    }
    return out;
  }
  throw invalid("Unsupported JPEG Lossless sample configuration.");
}

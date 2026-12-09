import { Budget, DecodeError, DECODE_LIMITS, type DataValue } from "./values";

/** CBOR tags we recognise. */
const TAG_EPOCH_DATETIME = 1; // seconds since the Unix epoch (RFC 7049 §2.4.1)
const TAG_EPOCH_DATETIME_FLOAT = 1;

const BREAK = Symbol("cbor-break");
type Decoded = DataValue | typeof BREAK;

class Reader {
  offset = 0;
  constructor(readonly bytes: Uint8Array, readonly view: DataView) {}

  remaining(): number {
    return this.bytes.length - this.offset;
  }

  need(count: number): void {
    if (this.offset + count > this.bytes.length) {
      throw new DecodeError("invalid-file", "Unexpected end of CBOR data.");
    }
  }

  readUint(size: number): bigint {
    this.need(size);
    let value = 0n;
    for (let i = 0; i < size; i += 1) {
      value = (value << 8n) | BigInt(this.bytes[this.offset + i]);
    }
    this.offset += size;
    return value;
  }

  readFloat16(): number {
    this.need(2);
    const half = this.view.getUint16(this.offset);
    this.offset += 2;
    const sign = half & 0x8000 ? -1 : 1;
    const exponent = (half >> 10) & 0x1f;
    const mantissa = half & 0x3ff;
    if (exponent === 0) return sign * mantissa * 2 ** -24;
    if (exponent === 0x1f) return mantissa === 0 ? sign * Infinity : Number.NaN;
    return sign * (1 + mantissa / 1024) * 2 ** (exponent - 15);
  }
}

function readLength(reader: Reader, additional: number): bigint {
  if (additional < 24) return BigInt(additional);
  if (additional === 24) return reader.readUint(1);
  if (additional === 25) return reader.readUint(2);
  if (additional === 26) return reader.readUint(4);
  if (additional === 27) return reader.readUint(8);
  if (additional === 31) return -1n; // indefinite length
  throw new DecodeError("invalid-file", `Invalid CBOR additional info ${additional}.`);
}

function decodeItem(reader: Reader, budget: Budget, depth: number): Decoded {
  if (depth > DECODE_LIMITS.maxDepth) {
    throw new DecodeError("resource-limit", `Nesting exceeds ${DECODE_LIMITS.maxDepth} levels.`);
  }
  reader.need(1);
  const initial = reader.bytes[reader.offset];
  reader.offset += 1;
  const major = initial >> 5;
  const additional = initial & 0x1f;

  budget.enter();
  switch (major) {
    case 0: {
      // unsigned integer
      const length = readLength(reader, additional);
      budget.leave();
      return { kind: "integer", value: length };
    }
    case 1: {
      // negative integer: -1 - n
      const length = readLength(reader, additional);
      budget.leave();
      return { kind: "integer", value: -1n - length };
    }
    case 2: {
      // byte string
      const value = readByteString(reader, additional);
      budget.leave();
      return { kind: "bytes", value };
    }
    case 3: {
      // text string
      const text = readTextString(reader, additional);
      budget.leave();
      return { kind: "string", value: text };
    }
    case 4: {
      // array
      const length = readLength(reader, additional);
      const items: DataValue[] = [];
      if (length === -1n) {
        for (;;) {
          if (peekBreak(reader)) break;
          items.push(asValue(decodeItem(reader, budget, depth + 1)));
        }
      } else {
        for (let i = 0n; i < length; i += 1n) items.push(asValue(decodeItem(reader, budget, depth + 1)));
      }
      budget.leave();
      return { kind: "array", items };
    }
    case 5: {
      // map
      const length = readLength(reader, additional);
      const entries: { key: DataValue; value: DataValue }[] = [];
      if (length === -1n) {
        for (;;) {
          if (peekBreak(reader)) break;
          const key = asValue(decodeItem(reader, budget, depth + 1));
          const value = asValue(decodeItem(reader, budget, depth + 1));
          entries.push({ key, value });
        }
      } else {
        for (let i = 0n; i < length; i += 1n) {
          const key = asValue(decodeItem(reader, budget, depth + 1));
          const value = asValue(decodeItem(reader, budget, depth + 1));
          entries.push({ key, value });
        }
      }
      budget.leave();
      return { kind: "map", entries };
    }
    case 6: {
      // tag
      const tag = readLength(reader, additional);
      const inner = asValue(decodeItem(reader, budget, depth + 1));
      budget.leave();
      return applyTag(Number(tag), inner);
    }
    case 7: {
      budget.leave();
      return decodeSimple(reader, additional);
    }
    default:
      budget.leave();
      throw new DecodeError("invalid-file", `Unknown CBOR major type ${major}.`);
  }
}

function applyTag(tag: number, inner: DataValue): DataValue {
  if (tag === TAG_EPOCH_DATETIME || tag === TAG_EPOCH_DATETIME_FLOAT) {
    let seconds: number | undefined;
    if (inner.kind === "integer") seconds = Number(inner.value);
    else if (inner.kind === "float") seconds = inner.value;
    if (seconds !== undefined && Number.isFinite(seconds)) {
      return { kind: "timestamp", value: new Date(seconds * 1000) };
    }
  }
  // Other tags are transparently unwrapped so the payload remains inspectable.
  return inner;
}

function decodeSimple(reader: Reader, additional: number): DataValue {
  if (additional === 20) return { kind: "boolean", value: false };
  if (additional === 21) return { kind: "boolean", value: true };
  if (additional === 22) return { kind: "null" };
  if (additional === 23) return { kind: "undefined" };
  if (additional === 25) return { kind: "float", value: reader.readFloat16() };
  if (additional === 26) {
    reader.need(4);
    const value = reader.view.getFloat32(reader.offset);
    reader.offset += 4;
    return { kind: "float", value };
  }
  if (additional === 27) {
    reader.need(8);
    const value = reader.view.getFloat64(reader.offset);
    reader.offset += 8;
    return { kind: "float", value };
  }
  if (additional === 24) {
    reader.need(1);
    reader.offset += 1; // simple value 32..255: not representable, skip payload byte
    return { kind: "integer", value: BigInt(additional) };
  }
  throw new DecodeError("invalid-file", `Unsupported CBOR simple value ${additional}.`);
}

function readByteString(reader: Reader, additional: number): Uint8Array {
  const length = readLength(reader, additional);
  if (length === -1n) {
    // indefinite: concatenation of definite byte strings
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      if (peekBreak(reader)) break;
      const chunk = readDefiniteByteString(reader);
      chunks.push(chunk);
      total += chunk.length;
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
      out.set(chunk, at);
      at += chunk.length;
    }
    return out;
  }
  return readDefiniteByteString(reader, Number(length));
}

function readDefiniteByteString(reader: Reader, lengthOverride?: number): Uint8Array {
  let length = lengthOverride;
  if (length === undefined) {
    reader.need(1);
    const initial = reader.bytes[reader.offset++];
    const len = readLength(reader, initial & 0x1f);
    length = Number(len);
  }
  reader.need(length);
  const out = reader.bytes.subarray(reader.offset, reader.offset + length);
  reader.offset += length;
  return out;
}

function readTextString(reader: Reader, additional: number): string {
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const length = readLength(reader, additional);
  if (length === -1n) {
    let text = "";
    for (;;) {
      if (peekBreak(reader)) break;
      text += decoder.decode(readDefiniteByteString(reader));
    }
    return text;
  }
  const bytes = readDefiniteByteString(reader, Number(length));
  return decoder.decode(bytes);
}

function peekBreak(reader: Reader): boolean {
  reader.need(1);
  if (reader.bytes[reader.offset] === 0xff) {
    reader.offset += 1;
    return true;
  }
  return false;
}

function asValue(item: Decoded): DataValue {
  if (item === BREAK) throw new DecodeError("invalid-file", "Unexpected CBOR break.");
  return item;
}

/** Decodes exactly one CBOR item from the start of `bytes`. */
export function decodeCbor(bytes: Uint8Array): DataValue {
  const reader = new Reader(bytes, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  const value = asValue(decodeItem(reader, new Budget(), 0));
  return value;
}

import { Budget, DecodeError, DECODE_LIMITS, type DataValue } from "./values";

class Reader {
  offset = 0;
  constructor(readonly bytes: Uint8Array, readonly view: DataView) {}

  need(count: number): void {
    if (this.offset + count > this.bytes.length) {
      throw new DecodeError("invalid-file", "Unexpected end of MessagePack data.");
    }
  }

  u8(): number {
    this.need(1);
    return this.bytes[this.offset++];
  }

  uint(size: number): number {
    this.need(size);
    let value = 0;
    for (let i = 0; i < size; i += 1) value = value * 256 + this.bytes[this.offset + i];
    this.offset += size;
    return value;
  }

  bigint(size: number): bigint {
    this.need(size);
    let value = 0n;
    for (let i = 0; i < size; i += 1) value = (value << 8n) | BigInt(this.bytes[this.offset + i]);
    this.offset += size;
    return value;
  }

  float32(): number {
    this.need(4);
    const value = this.view.getFloat32(this.offset);
    this.offset += 4;
    return value;
  }

  float64(): number {
    this.need(8);
    const value = this.view.getFloat64(this.offset);
    this.offset += 8;
    return value;
  }

  bytesOf(length: number): Uint8Array {
    this.need(length);
    const out = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return out;
  }
}

const utf8 = new TextDecoder("utf-8", { fatal: false });

function decodeItem(reader: Reader, budget: Budget, depth: number): DataValue {
  if (depth > DECODE_LIMITS.maxDepth) {
    throw new DecodeError("resource-limit", `Nesting exceeds ${DECODE_LIMITS.maxDepth} levels.`);
  }
  reader.need(1);
  const token = reader.bytes[reader.offset];
  reader.offset += 1;

  budget.enter();
  const result = decodeToken(reader, token, budget, depth);
  budget.leave();
  return result;
}

function decodeToken(reader: Reader, token: number, budget: Budget, depth: number): DataValue {
  // positive fixint 0x00-0x7f
  if (token <= 0x7f) return { kind: "integer", value: BigInt(token) };
  // fixmap 0x80-0x8f
  if (token >= 0x80 && token <= 0x8f) return readMap(reader, token & 0x0f, budget, depth);
  // fixarray 0x90-0x9f
  if (token >= 0x90 && token <= 0x9f) return readArray(reader, token & 0x0f, budget, depth);
  // fixstr 0xa0-0xbf
  if (token >= 0xa0 && token <= 0xbf) return { kind: "string", value: utf8.decode(reader.bytesOf(token & 0x1f)) };
  // negative fixint 0xe0-0xff
  if (token >= 0xe0) return { kind: "integer", value: BigInt(token - 0x100) };

  switch (token) {
    case 0xc0:
      return { kind: "null" };
    case 0xc2:
      return { kind: "boolean", value: false };
    case 0xc3:
      return { kind: "boolean", value: true };
    case 0xc4: // bin 8
      return { kind: "bytes", value: reader.bytesOf(reader.uint(1)) };
    case 0xc5: // bin 16
      return { kind: "bytes", value: reader.bytesOf(reader.uint(2)) };
    case 0xc6: // bin 32
      return { kind: "bytes", value: reader.bytesOf(reader.uint(4)) };
    case 0xc7: // ext 8
    case 0xc8: // ext 16
    case 0xc9: // ext 32
      return readExtension(reader, token);
    case 0xd4: // fixext 1
    case 0xd5: // fixext 2
    case 0xd6: // fixext 4
    case 0xd7: // fixext 8
    case 0xd8: // fixext 16
      return readFixExtension(reader, 1 << (token - 0xd4));
    case 0xca: // float 32
      return { kind: "float", value: reader.float32() };
    case 0xcb: // float 64
      return { kind: "float", value: reader.float64() };
    case 0xcc:
      return { kind: "integer", value: BigInt(reader.uint(1)) };
    case 0xcd:
      return { kind: "integer", value: BigInt(reader.uint(2)) };
    case 0xce:
      return { kind: "integer", value: BigInt(reader.uint(4)) };
    case 0xcf:
      return { kind: "integer", value: reader.bigint(8) };
    case 0xd0:
      return { kind: "integer", value: BigInt((reader.uint(1) << 24) >> 24) };
    case 0xd1:
      return { kind: "integer", value: BigInt((reader.uint(2) << 16) >> 16) };
    case 0xd2:
      return { kind: "integer", value: BigInt((reader.uint(4) | 0)) };
    case 0xd3:
      return { kind: "integer", value: BigInt.asIntN(64, reader.bigint(8)) };
    case 0xd9: // str 8
      return { kind: "string", value: utf8.decode(reader.bytesOf(reader.uint(1))) };
    case 0xda: // str 16
      return { kind: "string", value: utf8.decode(reader.bytesOf(reader.uint(2))) };
    case 0xdb: // str 32
      return { kind: "string", value: utf8.decode(reader.bytesOf(reader.uint(4))) };
    case 0xdc: // array 16
      return readArray(reader, reader.uint(2), budget, depth);
    case 0xdd: // array 32
      return readArray(reader, reader.uint(4), budget, depth);
    case 0xde: // map 16
      return readMap(reader, reader.uint(2), budget, depth);
    case 0xdf: // map 32
      return readMap(reader, reader.uint(4), budget, depth);
    default:
      throw new DecodeError("invalid-file", `Unsupported MessagePack token 0x${token.toString(16)}.`);
  }
}

function readArray(reader: Reader, length: number, budget: Budget, depth: number): DataValue {
  const items: DataValue[] = [];
  for (let i = 0; i < length; i += 1) items.push(decodeItem(reader, budget, depth + 1));
  return { kind: "array", items };
}

function readMap(reader: Reader, length: number, budget: Budget, depth: number): DataValue {
  const entries: { key: DataValue; value: DataValue }[] = [];
  for (let i = 0; i < length; i += 1) {
    const key = decodeItem(reader, budget, depth + 1);
    const value = decodeItem(reader, budget, depth + 1);
    entries.push({ key, value });
  }
  return { kind: "map", entries };
}

function readExtension(reader: Reader, token: number): DataValue {
  const length = token === 0xc7 ? reader.uint(1) : token === 0xc8 ? reader.uint(2) : reader.uint(4);
  return readExtPayload(reader, length);
}

function readFixExtension(reader: Reader, length: number): DataValue {
  return readExtPayload(reader, length);
}

function readExtPayload(reader: Reader, length: number): DataValue {
  reader.need(1);
  const type = reader.bytes[reader.offset++];
  const payload = reader.bytesOf(length);
  // timestamp ext type -1 (0xff), 4/8/12 byte forms per the MessagePack spec.
  if (type === 0xff && (payload.length === 4 || payload.length === 8 || payload.length === 12)) {
    let seconds: number;
    let nanos = 0;
    if (payload.length === 4) {
      seconds = new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0);
    } else if (payload.length === 8) {
      const view = new DataView(payload.buffer, payload.byteOffset, 8);
      nanos = view.getUint32(0);
      seconds = view.getInt32(4);
    } else {
      nanos = new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0);
      seconds = Number(new DataView(payload.buffer, payload.byteOffset + 4, 8).getBigInt64(0));
    }
    return { kind: "timestamp", value: new Date(seconds * 1000 + Math.floor(nanos / 1e6)) };
  }
  return { kind: "bytes", value: payload };
}

/** Decodes exactly one MessagePack value from the start of `bytes`. */
export function decodeMsgpack(bytes: Uint8Array): DataValue {
  const reader = new Reader(bytes, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return decodeItem(reader, new Budget(), 0);
}

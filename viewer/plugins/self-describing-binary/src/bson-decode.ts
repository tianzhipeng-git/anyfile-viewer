import { Budget, DecodeError, DECODE_LIMITS, type DataValue } from "./values";

// BSON element type bytes (bsonspec.org).
const T_DOUBLE = 0x01;
const T_STRING = 0x02;
const T_DOCUMENT = 0x03;
const T_ARRAY = 0x04;
const T_BINARY = 0x05;
const T_UNDEFINED = 0x06;
const T_OBJECT_ID = 0x07;
const T_BOOLEAN = 0x08;
const T_DATETIME = 0x09;
const T_NULL = 0x0a;
const T_REGEX = 0x0b;
const T_DBPOINTER = 0x0c;
const T_JS = 0x0d;
const T_SYMBOL = 0x0e;
const T_JS_SCOPE = 0x0f;
const T_INT32 = 0x10;
const T_TIMESTAMP = 0x11;
const T_INT64 = 0x12;
const T_DECIMAL128 = 0x13;
const T_MINKEY = 0xff;
const T_MAXKEY = 0x7f;

class Reader {
  offset = 0;
  constructor(readonly bytes: Uint8Array, readonly view: DataView) {}

  need(count: number): void {
    if (this.offset + count > this.bytes.length) {
      throw new DecodeError("invalid-file", "Unexpected end of BSON data.");
    }
  }

  int32(): number {
    this.need(4);
    const value = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return value;
  }

  uint32(): number {
    this.need(4);
    const value = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return value;
  }

  int64(): bigint {
    this.need(8);
    const value = this.view.getBigInt64(this.offset, true);
    this.offset += 8;
    return value;
  }

  cstring(): string {
    const start = this.offset;
    while (this.offset < this.bytes.length && this.bytes[this.offset] !== 0) this.offset += 1;
    if (this.offset >= this.bytes.length) throw new DecodeError("invalid-file", "Unterminated BSON cstring.");
    const text = new TextDecoder("utf-8", { fatal: false }).decode(this.bytes.subarray(start, this.offset));
    this.offset += 1; // skip NUL
    return text;
  }

  bytesOf(length: number): Uint8Array {
    this.need(length);
    const out = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return out;
  }
}

/** Reads a length-prefixed BSON string (int32 length includes the trailing NUL). */
function readBsonString(reader: Reader): string {
  const length = reader.int32();
  if (length < 1) throw new DecodeError("invalid-file", "Invalid BSON string length.");
  reader.need(length);
  const out = new TextDecoder("utf-8", { fatal: false }).decode(reader.bytes.subarray(reader.offset, reader.offset + length - 1));
  reader.offset += length;
  return out;
}

const utf8 = new TextDecoder("utf-8", { fatal: false });

/** Decodes a BSON document (or array) whose body starts at the reader's current offset. */
function readDocument(reader: Reader, budget: Budget, depth: number, asArray: boolean): DataValue {
  if (depth > DECODE_LIMITS.maxDepth) {
    throw new DecodeError("resource-limit", `Nesting exceeds ${DECODE_LIMITS.maxDepth} levels.`);
  }
  const start = reader.offset;
  const size = reader.int32();
  if (size < 5 || start + size > reader.bytes.length) {
    throw new DecodeError("invalid-file", "Invalid BSON document length.");
  }
  const end = start + size - 1; // last byte is the trailing NUL
  const entries: { key: DataValue; value: DataValue }[] = [];
  const items: DataValue[] = [];

  while (reader.offset < end) {
    budget.enter();
    const type = reader.bytes[reader.offset++];
    const name = reader.cstring();
    const value = readValue(reader, type, budget, depth + 1);
    budget.leave();
    if (asArray) {
      items.push(value);
    } else {
      entries.push({ key: { kind: "string", value: name }, value });
    }
  }
  if (reader.bytes[reader.offset] !== 0) throw new DecodeError("invalid-file", "BSON document missing terminator.");
  reader.offset = end + 1;
  return asArray ? { kind: "array", items } : { kind: "map", entries };
}

function readValue(reader: Reader, type: number, budget: Budget, depth: number): DataValue {
  switch (type) {
    case T_DOUBLE:
      reader.need(8);
      {
        const value = reader.view.getFloat64(reader.offset, true);
        reader.offset += 8;
        return { kind: "float", value };
      }
    case T_STRING:
    case T_SYMBOL:
    case T_JS:
      return { kind: "string", value: readBsonString(reader) };
    case T_DOCUMENT:
      return readDocument(reader, budget, depth, false);
    case T_ARRAY:
      return readDocument(reader, budget, depth, true);
    case T_BINARY: {
      const length = reader.int32();
      const subtype = reader.bytesOf(1)[0];
      const data = reader.bytesOf(length);
      // Old binary subtype 0x02 embeds an extra int32 length prefix.
      if (subtype === 0x02 && length >= 4) {
        const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
        const inner = view.getInt32(0, true);
        return { kind: "bytes", value: data.subarray(4, 4 + inner) };
      }
      return { kind: "bytes", value: data };
    }
    case T_UNDEFINED:
      return { kind: "undefined" };
    case T_OBJECT_ID:
      return { kind: "bytes", value: reader.bytesOf(12) };
    case T_BOOLEAN: {
      const value = reader.bytesOf(1)[0] === 1;
      return { kind: "boolean", value };
    }
    case T_DATETIME: {
      const ms = reader.int64();
      return { kind: "timestamp", value: new Date(Number(ms)) };
    }
    case T_NULL:
      return { kind: "null" };
    case T_REGEX: {
      const pattern = reader.cstring();
      const options = reader.cstring();
      return { kind: "string", value: `/${pattern}/${options}` };
    }
    case T_DBPOINTER: {
      readBsonString(reader);
      return { kind: "bytes", value: reader.bytesOf(12) };
    }
    case T_JS_SCOPE: {
      // int32 total size, string code, then a scope document.
      const totalStart = reader.offset;
      const total = reader.int32();
      const code = readBsonString(reader);
      const scope = readDocument(reader, budget, depth, false);
      reader.offset = totalStart + total;
      return { kind: "map", entries: [{ key: { kind: "string", value: "code" }, value: { kind: "string", value: code } }, { key: { kind: "string", value: "scope" }, value: scope }] };
    }
    case T_INT32:
      return { kind: "integer", value: BigInt(reader.int32()) };
    case T_TIMESTAMP:
      // increment (uint32) then time (uint32); expose as ISO time is ambiguous, keep raw pair.
      {
        const increment = reader.uint32();
        const time = reader.uint32();
        return { kind: "string", value: `Timestamp(t=${time}, i=${increment})` };
      }
    case T_INT64:
      return { kind: "integer", value: reader.int64() };
    case T_DECIMAL128:
      return { kind: "bytes", value: reader.bytesOf(16) };
    case T_MINKEY:
      return { kind: "string", value: "MinKey" };
    case T_MAXKEY:
      return { kind: "string", value: "MaxKey" };
    default:
      throw new DecodeError("invalid-file", `Unsupported BSON element type 0x${type.toString(16)}.`);
  }
}

/** Decodes a single top-level BSON document from `bytes`. */
export function decodeBson(bytes: Uint8Array): DataValue {
  const reader = new Reader(bytes, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return readDocument(reader, new Budget(), 0, false);
}

/**
 * Whether `bytes` begins with a top-level BSON document. A BSON document is
 * length-prefixed (little-endian int32) and terminated by a 0x00 byte; for a single
 * document the declared size equals the file size. An empty document is exactly 5 bytes.
 */
export function looksLikeBson(bytes: Uint8Array, fileSize: number, tailByte?: number): boolean {
  if (bytes.length < 5) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = view.getInt32(0, true);
  if (size < 5 || size !== fileSize) return false;
  // Single top-level document: the whole file is one doc ending in 0x00.
  const terminator = size <= bytes.length ? bytes[size - 1] : tailByte;
  return terminator === 0;
}

export { utf8 };

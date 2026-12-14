import { abortError, selectMessages, ViewerError, type Locale } from "@anyfile/viewer-protocol";

import type { ModelDocument, ModelMetadataEntry, ModelTensor } from "./types";

export const MAX_SAFETENSORS_HEADER_BYTES = 100 * 1024 * 1024;
const CHUNK_BYTES = 256 * 1024;
const MAX_JSON_DEPTH = 16;

export type ByteRangeReader = (offset: number, length: number, signal: AbortSignal) => Promise<Uint8Array>;

function safetensorsCopy(locale: Locale) {
  return selectMessages(locale, {
    en: {
      headerTooLarge: "Safetensors header exceeds the 100 MiB browser limit.",
      invalidLength: "Invalid safetensors header length or truncated file.",
      invalidJson: "Safetensors header is not valid JSON.",
      invalidStructure: "Invalid safetensors header structure.",
      missingDesc: (name: string) => `Tensor ${name} is missing its descriptor.`,
      missingDtype: (name: string) => `Tensor ${name} is missing its data type.`,
      invalidShape: (name: string) => `Tensor ${name} has an invalid shape.`,
      invalidOffsets: (name: string) => `Tensor ${name} has invalid data offsets.`,
      byteMismatch: (name: string) => `Tensor ${name} byte length does not match its shape or data type.`,
      noTensors: "This safetensors file does not contain any tensors.",
    },
    "zh-CN": {
      headerTooLarge: "Safetensors 头部超过 100 MiB 浏览器安全上限。",
      invalidLength: "Safetensors 头部长度无效或文件被截断。",
      invalidJson: "Safetensors 头部不是有效的 JSON。",
      invalidStructure: "Safetensors 头部结构无效。",
      missingDesc: (name: string) => `张量 ${name} 缺少描述。`,
      missingDtype: (name: string) => `张量 ${name} 缺少数据类型。`,
      invalidShape: (name: string) => `张量 ${name} 的形状无效。`,
      invalidOffsets: (name: string) => `张量 ${name} 的偏移无效。`,
      byteMismatch: (name: string) => `张量 ${name} 的字节数与形状或类型不符。`,
      noTensors: "Safetensors 文件不包含任何张量。",
    },
  });
}

const DTYPE_BYTES: Record<string, number> = {
  BOOL: 1, U8: 1, I8: 1, F8_E4M3: 1, F8_E5M2: 1,
  I16: 2, U16: 2, F16: 2, BF16: 2,
  I32: 4, U32: 4, F32: 4,
  I64: 8, U64: 8, F64: 8,
};

type HeaderEntry = {
  dtype?: unknown;
  shape?: unknown;
  data_offsets?: unknown;
};

type Copy = ReturnType<typeof safetensorsCopy>;

function elementBytes(dtype: string): number | undefined {
  return DTYPE_BYTES[dtype];
}

function isUintArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((item) => typeof item === "number" && Number.isInteger(item) && item >= 0);
}

function appendHeaderEntry(
  name: string,
  entry: unknown,
  payloadSize: number,
  copy: Copy,
  metadata: ModelMetadataEntry[],
  tensors: ModelTensor[],
  totals: { parameters: number; bytes: number },
): void {
  if (name === "__metadata__") {
    if (typeof entry === "object" && entry !== null) {
      for (const [key, value] of Object.entries(entry)) metadata.push({ key, value: String(value) });
    }
    return;
  }
  if (typeof entry !== "object" || entry === null) throw new ViewerError("invalid-file", copy.missingDesc(name));
  const record = entry as HeaderEntry;
  const dtype = typeof record.dtype === "string" ? record.dtype : undefined;
  if (!dtype) throw new ViewerError("invalid-file", copy.missingDtype(name));
  if (!isUintArray(record.shape)) throw new ViewerError("invalid-file", copy.invalidShape(name));
  const offsets = record.data_offsets;
  if (!isUintArray(offsets) || offsets.length !== 2 || offsets[0] > offsets[1] || offsets[1] > payloadSize) {
    throw new ViewerError("invalid-file", copy.invalidOffsets(name));
  }

  const shape = record.shape;
  const elementCount = shape.reduce((product, dimension) => product * dimension, 1);
  const byteLength = offsets[1] - offsets[0];
  const expected = elementBytes(dtype) !== undefined ? elementCount * elementBytes(dtype)! : byteLength;
  if (byteLength !== expected) {
    throw new ViewerError("invalid-file", copy.byteMismatch(name));
  }

  totals.parameters += elementCount;
  totals.bytes += byteLength;
  tensors.push({ name, shape, dtype, bytes: byteLength });
}

function buildDocument(
  metadata: ModelMetadataEntry[],
  tensors: ModelTensor[],
  totals: { parameters: number; bytes: number },
  copy: Copy,
): ModelDocument {
  if (tensors.length === 0) throw new ViewerError("invalid-file", copy.noTensors);
  return {
    format: "safetensors",
    name: "Safetensors",
    version: "Safetensors",
    tensorCount: tensors.length,
    totalParameters: totals.parameters,
    totalBytes: totals.bytes,
    metadata,
    tensors,
  };
}

/**
 * Incremental UTF-8 JSON reader over fixed-size byte chunks.
 * Parses one top-level object entry at a time so multi-MB safetensors headers
 * never require buffering the full JSON text or full parsed AST in memory.
 */
class StreamingJsonReader {
  private readonly decoder = new TextDecoder("utf-8", { fatal: true });
  private buffer = "";
  private pos = 0;
  private byteOffset: number;
  private readonly byteEnd: number;
  private eof = false;

  constructor(
    private readonly readRange: ByteRangeReader,
    startOffset: number,
    length: number,
    private readonly signal: AbortSignal,
    private readonly invalidJsonMessage: string,
  ) {
    this.byteOffset = startOffset;
    this.byteEnd = startOffset + length;
  }

  private fail(): never {
    throw new ViewerError("invalid-file", this.invalidJsonMessage);
  }

  private async ensure(minChars = 1): Promise<boolean> {
    while (this.buffer.length - this.pos < minChars && !this.eof) {
      if (this.signal.aborted) throw abortError();
      if (this.pos > 0) {
        this.buffer = this.buffer.slice(this.pos);
        this.pos = 0;
      }
      const remaining = this.byteEnd - this.byteOffset;
      if (remaining <= 0) {
        this.eof = true;
        try {
          this.buffer += this.decoder.decode();
        } catch {
          this.fail();
        }
        break;
      }
      const chunkLen = Math.min(CHUNK_BYTES, remaining);
      const bytes = await this.readRange(this.byteOffset, chunkLen, this.signal);
      if (this.signal.aborted) throw abortError();
      if (bytes.byteLength === 0) {
        this.eof = true;
        this.fail();
      }
      this.byteOffset += bytes.byteLength;
      try {
        this.buffer += this.decoder.decode(bytes, { stream: this.byteOffset < this.byteEnd });
        if (this.byteOffset >= this.byteEnd) {
          this.eof = true;
          this.buffer += this.decoder.decode();
        }
      } catch {
        this.fail();
      }
    }
    return this.buffer.length - this.pos >= minChars;
  }

  async skipWhitespace(): Promise<void> {
    while (await this.ensure(1)) {
      while (this.pos < this.buffer.length) {
        const ch = this.buffer.charCodeAt(this.pos);
        if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
          this.pos += 1;
        } else {
          return;
        }
      }
    }
  }

  async peek(): Promise<string | undefined> {
    if (!(await this.ensure(1))) return undefined;
    return this.buffer[this.pos];
  }

  async expectChar(expected: string): Promise<void> {
    await this.skipWhitespace();
    if (!(await this.ensure(1)) || this.buffer[this.pos] !== expected) this.fail();
    this.pos += 1;
  }

  async readString(): Promise<string> {
    await this.skipWhitespace();
    if (!(await this.ensure(1)) || this.buffer[this.pos] !== '"') this.fail();
    this.pos += 1;
    let out = "";
    while (true) {
      if (!(await this.ensure(1))) this.fail();
      let start = this.pos;
      while (this.pos < this.buffer.length) {
        const code = this.buffer.charCodeAt(this.pos);
        if (code === 0x22) { // '"'
          out += this.buffer.slice(start, this.pos);
          this.pos += 1;
          return out;
        }
        if (code === 0x5c) { // '\'
          out += this.buffer.slice(start, this.pos);
          this.pos += 1;
          if (!(await this.ensure(1))) this.fail();
          const esc = this.buffer[this.pos++];
          switch (esc) {
            case '"': out += '"'; break;
            case "\\": out += "\\"; break;
            case "/": out += "/"; break;
            case "b": out += "\b"; break;
            case "f": out += "\f"; break;
            case "n": out += "\n"; break;
            case "r": out += "\r"; break;
            case "t": out += "\t"; break;
            case "u": {
              if (!(await this.ensure(4))) this.fail();
              const hex = this.buffer.slice(this.pos, this.pos + 4);
              if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail();
              this.pos += 4;
              out += String.fromCharCode(Number.parseInt(hex, 16));
              break;
            }
            default:
              this.fail();
          }
          start = this.pos;
          continue;
        }
        if (code < 0x20) this.fail();
        this.pos += 1;
      }
      out += this.buffer.slice(start, this.pos);
    }
  }

  async readValue(depth = 0): Promise<unknown> {
    if (depth > MAX_JSON_DEPTH) this.fail();
    await this.skipWhitespace();
    const ch = await this.peek();
    if (ch === undefined) this.fail();
    if (ch === '"') return this.readString();
    if (ch === "{") return this.readObject(depth + 1);
    if (ch === "[") return this.readArray(depth + 1);
    if (ch === "t") {
      if (!(await this.ensure(4)) || this.buffer.slice(this.pos, this.pos + 4) !== "true") this.fail();
      this.pos += 4;
      return true;
    }
    if (ch === "f") {
      if (!(await this.ensure(5)) || this.buffer.slice(this.pos, this.pos + 5) !== "false") this.fail();
      this.pos += 5;
      return false;
    }
    if (ch === "n") {
      if (!(await this.ensure(4)) || this.buffer.slice(this.pos, this.pos + 4) !== "null") this.fail();
      this.pos += 4;
      return null;
    }
    if (ch === "-" || (ch >= "0" && ch <= "9")) return this.readNumber();
    this.fail();
  }

  private async readNumber(): Promise<number> {
    let raw = "";
    while (await this.ensure(1)) {
      const ch = this.buffer[this.pos]!;
      if ((ch >= "0" && ch <= "9") || ch === "-" || ch === "+" || ch === "." || ch === "e" || ch === "E") {
        raw += ch;
        this.pos += 1;
      } else {
        break;
      }
    }
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw)) this.fail();
    const value = Number(raw);
    if (!Number.isFinite(value)) this.fail();
    return value;
  }

  private async readArray(depth: number): Promise<unknown[]> {
    this.pos += 1; // '['
    await this.skipWhitespace();
    const items: unknown[] = [];
    if ((await this.peek()) === "]") {
      this.pos += 1;
      return items;
    }
    while (true) {
      items.push(await this.readValue(depth));
      await this.skipWhitespace();
      const next = await this.peek();
      if (next === ",") {
        this.pos += 1;
        continue;
      }
      if (next === "]") {
        this.pos += 1;
        return items;
      }
      this.fail();
    }
  }

  private async readObject(depth: number): Promise<Record<string, unknown>> {
    this.pos += 1; // '{'
    await this.skipWhitespace();
    const obj: Record<string, unknown> = {};
    if ((await this.peek()) === "}") {
      this.pos += 1;
      return obj;
    }
    while (true) {
      const key = await this.readString();
      await this.expectChar(":");
      obj[key] = await this.readValue(depth);
      await this.skipWhitespace();
      const next = await this.peek();
      if (next === ",") {
        this.pos += 1;
        continue;
      }
      if (next === "}") {
        this.pos += 1;
        return obj;
      }
      this.fail();
    }
  }

  async assertEof(): Promise<void> {
    await this.skipWhitespace();
    if ((await this.peek()) !== undefined) this.fail();
  }
}

/**
 * Streams and parses a safetensors header in fixed-size chunks without reading
 * the full header or tensor data into a single contiguous buffer.
 */
export async function parseSafetensorsStream(
  fileSize: number,
  headerLength: number,
  readRange: ByteRangeReader,
  signal: AbortSignal,
  locale: Locale = "en",
): Promise<ModelDocument> {
  const copy = safetensorsCopy(locale);
  if (headerLength <= 0 || headerLength > fileSize - 8) {
    throw new ViewerError("invalid-file", copy.invalidLength);
  }
  if (headerLength > MAX_SAFETENSORS_HEADER_BYTES) {
    throw new ViewerError("resource-limit", copy.headerTooLarge);
  }

  const reader = new StreamingJsonReader(readRange, 8, headerLength, signal, copy.invalidJson);
  await reader.skipWhitespace();
  const first = await reader.peek();
  if (first !== "{") {
    // Distinguish valid non-object JSON (e.g. `[]`, `123`) from invalid JSON.
    await reader.readValue(0);
    await reader.assertEof();
    throw new ViewerError("invalid-file", copy.invalidStructure);
  }
  await reader.expectChar("{");
  await reader.skipWhitespace();

  const payloadSize = fileSize - 8 - headerLength;
  const metadata: ModelMetadataEntry[] = [];
  const tensors: ModelTensor[] = [];
  const totals = { parameters: 0, bytes: 0 };

  if ((await reader.peek()) === "}") {
    await reader.expectChar("}");
  } else {
    while (true) {
      const name = await reader.readString();
      await reader.expectChar(":");
      const entry = await reader.readValue(1);
      appendHeaderEntry(name, entry, payloadSize, copy, metadata, tensors, totals);
      await reader.skipWhitespace();
      const next = await reader.peek();
      if (next === ",") {
        await reader.expectChar(",");
        continue;
      }
      if (next === "}") {
        await reader.expectChar("}");
        break;
      }
      throw new ViewerError("invalid-file", copy.invalidJson);
    }
  }
  await reader.assertEof();
  return buildDocument(metadata, tensors, totals, copy);
}

/**
 * Parse a safetensors header already in memory.
 */
export function parseSafetensorsHeader(
  fileSize: number,
  headerLength: number,
  headerBytes: Uint8Array,
  locale: Locale = "en",
): ModelDocument {
  const copy = safetensorsCopy(locale);
  if (headerLength <= 0 || headerLength > fileSize - 8) {
    throw new ViewerError("invalid-file", copy.invalidLength);
  }
  if (headerLength > MAX_SAFETENSORS_HEADER_BYTES) {
    throw new ViewerError("resource-limit", copy.headerTooLarge);
  }

  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(headerBytes));
  } catch {
    throw new ViewerError("invalid-file", copy.invalidJson);
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    throw new ViewerError("invalid-file", copy.invalidStructure);
  }

  const payloadSize = fileSize - 8 - headerLength;
  const metadata: ModelMetadataEntry[] = [];
  const tensors: ModelTensor[] = [];
  const totals = { parameters: 0, bytes: 0 };
  for (const [name, entry] of Object.entries(json as Record<string, unknown>)) {
    appendHeaderEntry(name, entry, payloadSize, copy, metadata, tensors, totals);
  }
  return buildDocument(metadata, tensors, totals, copy);
}

export function readSafetensorsHeaderLength(view: DataView): number {
  const low = view.getUint32(0, true);
  const high = view.getUint32(4, true);
  return high * 0x1_0000_0000 + low;
}

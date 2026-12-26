/** FIT protocol record decoder: file header, definition messages and data messages. */

export const FIT_EPOCH_MS = 631_065_600_000;
export const FIT_MAX_MESSAGES = 200_000;

export type FitDecodeFailure = "invalid" | "limit";

export class FitDecodeError extends Error {
  readonly failure: FitDecodeFailure;

  constructor(message: string, failure: FitDecodeFailure = "invalid") {
    super(message);
    this.name = "FitDecodeError";
    this.failure = failure;
  }
}

export interface FitDecodedMessage {
  readonly global: number;
  /** Raw field values keyed by FIT field number; absent when the device sent the invalid sentinel. */
  readonly values: ReadonlyMap<number, number | string>;
}

export interface FitDecodeResult {
  readonly headerSize: number;
  readonly protocolMajor: number;
  readonly protocolMinor: number;
  readonly profileVersion: number;
  readonly messages: readonly FitDecodedMessage[];
  /** False when the trailing CRC is missing or does not match the decoded bytes. */
  readonly integrityVerified: boolean;
}

interface BaseType {
  readonly size: number;
  readonly kind: "uint" | "int" | "float" | "string" | "bytes";
  readonly invalid?: number | bigint;
}

const BASE_TYPES: Readonly<Record<number, BaseType>> = {
  0x00: { size: 1, kind: "uint", invalid: 0xff },
  0x01: { size: 1, kind: "int", invalid: 0x7f },
  0x02: { size: 1, kind: "uint", invalid: 0xff },
  0x03: { size: 2, kind: "int", invalid: 0x7fff },
  0x04: { size: 2, kind: "uint", invalid: 0xffff },
  0x05: { size: 4, kind: "int", invalid: 0x7fffffff },
  0x06: { size: 4, kind: "uint", invalid: 0xffffffff },
  0x07: { size: 1, kind: "string" },
  0x08: { size: 4, kind: "float" },
  0x09: { size: 8, kind: "float" },
  0x0a: { size: 1, kind: "uint", invalid: 0xff },
  0x0b: { size: 2, kind: "uint", invalid: 0xffff },
  0x0c: { size: 4, kind: "uint", invalid: 0xffffffff },
  0x0d: { size: 1, kind: "bytes" },
  0x0e: { size: 8, kind: "int", invalid: 0x7fffffffffffffffn },
  0x0f: { size: 8, kind: "uint", invalid: 0xffffffffffffffffn },
  0x10: { size: 8, kind: "uint", invalid: 0xffffffffffffffffn },
};

const CRC_TABLE = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];

export function fitCrc(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0;
  for (let offset = start; offset < end; offset += 1) {
    const byte = bytes[offset];
    crc = (crc >> 4) ^ CRC_TABLE[(crc ^ byte) & 0x0f];
    crc = (crc >> 4) ^ CRC_TABLE[(crc ^ (byte >> 4)) & 0x0f];
  }
  return crc & 0xffff;
}

interface FieldDefinition {
  readonly number: number;
  readonly size: number;
  readonly baseType: BaseType;
}

interface LocalDefinition {
  readonly global: number;
  readonly bigEndian: boolean;
  readonly fields: readonly FieldDefinition[];
  readonly developerSizes: readonly number[];
}

function decodeAscii(bytes: Uint8Array, offset: number) {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

function readInteger(bytes: Uint8Array, offset: number, size: number, bigEndian: boolean, signed: boolean) {
  let value = 0;
  for (let index = 0; index < size; index += 1) {
    const byte = bytes[offset + (bigEndian ? index : size - 1 - index)];
    value = value * 256 + byte;
  }
  if (!signed || value < 2 ** (size * 8 - 1)) return value;
  return value - 2 ** (size * 8);
}

function readString(bytes: Uint8Array, offset: number, size: number) {
  let end = offset;
  const limit = offset + size;
  while (end < limit && bytes[end] !== 0) end += 1;
  return new TextDecoder().decode(bytes.subarray(offset, end));
}

function readFloat(bytes: Uint8Array, offset: number, size: number, bigEndian: boolean) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, size);
  const value = size === 4 ? view.getFloat32(0, !bigEndian) : view.getFloat64(0, !bigEndian);
  return Number.isFinite(value) ? value : undefined;
}

function readFieldValue(
  bytes: Uint8Array,
  offset: number,
  field: FieldDefinition,
  bigEndian: boolean,
): number | string | undefined {
  if (offset + field.size > bytes.length) return undefined;
  const { baseType } = field;
  if (baseType.kind === "string") return readString(bytes, offset, field.size) || undefined;
  if (baseType.kind === "bytes") return undefined;
  if (baseType.kind === "float") return readFloat(bytes, offset, field.size, bigEndian);
  if (field.size > baseType.size) return undefined;
  const signed = baseType.kind === "int";
  const value = readInteger(bytes, offset, field.size, bigEndian, signed);
  if (baseType.invalid !== undefined && value === Number(baseType.invalid)) return undefined;
  return value;
}

function readDefinition(bytes: Uint8Array, offset: number): { definition: LocalDefinition; next: number } {
  let cursor = offset + 1;
  if (cursor + 5 > bytes.length) throw new FitDecodeError("Truncated definition message.");
  const bigEndian = bytes[cursor + 1] === 1;
  const global = bytes[cursor + 2] | (bytes[cursor + 3] << 8);
  const fieldCount = bytes[cursor + 4];
  cursor += 5;
  if (fieldCount === 0 || cursor + fieldCount * 3 > bytes.length) {
    throw new FitDecodeError("Definition message has no fields or runs past the file end.");
  }
  const fields: FieldDefinition[] = [];
  for (let index = 0; index < fieldCount; index += 1) {
    const baseType = BASE_TYPES[bytes[cursor + 2] & 0x1f];
    if (!baseType) throw new FitDecodeError("Definition message uses an unknown base type.");
    fields.push({ number: bytes[cursor], size: bytes[cursor + 1], baseType });
    cursor += 3;
  }
  const developerSizes: number[] = [];
  if (bytes[offset] & 0x20) {
    if (cursor >= bytes.length) throw new FitDecodeError("Truncated developer field count.");
    const developerCount = bytes[cursor];
    cursor += 1;
    if (cursor + developerCount * 3 > bytes.length) throw new FitDecodeError("Truncated developer field definitions.");
    for (let index = 0; index < developerCount; index += 1) {
      developerSizes.push(bytes[cursor + 1]);
      cursor += 3;
    }
  }
  return { definition: { global, bigEndian, fields, developerSizes }, next: cursor };
}

/** Compressed-timestamp records carry the timestamp in the header, not in the payload. */
function payloadSize(definition: LocalDefinition, omitTimestamp: boolean) {
  return definition.fields.reduce((total, field) => total + (omitTimestamp && field.number === 253 ? 0 : field.size), 0)
    + definition.developerSizes.reduce((total, size) => total + size, 0);
}

function readData(
  bytes: Uint8Array,
  offset: number,
  definition: LocalDefinition,
  omitTimestamp = false,
): ReadonlyMap<number, number | string> {
  const values = new Map<number, number | string>();
  let cursor = offset;
  for (const field of definition.fields) {
    if (omitTimestamp && field.number === 253) continue;
    const value = readFieldValue(bytes, cursor, field, definition.bigEndian);
    if (value !== undefined) values.set(field.number, value);
    cursor += field.size;
  }
  return values;
}

/**
 * Decodes FIT records between the header and the trailing CRC. Every loop advances past a
 * record that was fully validated against its definition, so hostile input cannot stall it.
 */
export function decodeFit(bytes: Uint8Array, maxMessages = FIT_MAX_MESSAGES): FitDecodeResult {
  if (bytes.length < 14) throw new FitDecodeError("File is shorter than a FIT header.");
  const headerSize = bytes[0];
  if (headerSize !== 12 && headerSize !== 14) throw new FitDecodeError("Unsupported FIT header size.");
  if (decodeAscii(bytes, 8) !== ".FIT") throw new FitDecodeError("Missing .FIT signature.");
  const protocolVersion = bytes[1];
  const profileVersion = bytes[2] | (bytes[3] << 8);
  const dataSize = (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0;
  // A zero data size means the records run to the end of the file (minus the trailing CRC).
  const dataEnd = dataSize === 0 ? bytes.length - 2 : headerSize + dataSize;
  if (dataEnd < headerSize || dataEnd > bytes.length) throw new FitDecodeError("FIT data section runs past the file end.");
  const hasCrc = dataEnd + 2 <= bytes.length;
  const integrityVerified = hasCrc && fitCrc(bytes, 0, dataEnd) === (bytes[dataEnd] | (bytes[dataEnd + 1] << 8));

  const definitions: (LocalDefinition | undefined)[] = new Array(16).fill(undefined);
  const messages: FitDecodedMessage[] = [];
  let offset = headerSize;
  let lastTimestamp: number | undefined;
  while (offset < dataEnd) {
    if (messages.length >= maxMessages) throw new FitDecodeError("FIT file holds too many messages.", "limit");
    const header = bytes[offset];
    if (header & 0x80) {
      const localType = (header >> 5) & 0x03;
      const definition = definitions[localType];
      if (!definition) throw new FitDecodeError("Compressed timestamp record has no definition.");
      const size = payloadSize(definition, true);
      if (offset + 1 + size > dataEnd) throw new FitDecodeError("Truncated compressed timestamp record.");
      const values = new Map(readData(bytes, offset + 1, definition, true));
      const timeOffset = header & 0x1f;
      if (lastTimestamp !== undefined) {
        const base = lastTimestamp - (lastTimestamp % 32);
        const timestamp = base + timeOffset <= lastTimestamp ? base + timeOffset + 32 : base + timeOffset;
        values.set(253, timestamp);
        lastTimestamp = timestamp;
      }
      messages.push({ global: definition.global, values });
      offset += 1 + size;
      continue;
    }
    const localType = header & 0x0f;
    if (header & 0x40) {
      const { definition, next } = readDefinition(bytes, offset);
      definitions[localType] = definition;
      offset = next;
      continue;
    }
    const definition = definitions[localType];
    if (!definition) throw new FitDecodeError("Data record has no definition.");
    const size = payloadSize(definition, false);
    if (offset + 1 + size > dataEnd) throw new FitDecodeError("Truncated data record.");
    const values = readData(bytes, offset + 1, definition);
    const timestamp = values.get(253);
    if (typeof timestamp === "number") lastTimestamp = timestamp;
    messages.push({ global: definition.global, values });
    offset += 1 + size;
  }
  return {
    headerSize,
    protocolMajor: protocolVersion >> 4,
    protocolMinor: protocolVersion & 0x0f,
    profileVersion,
    messages,
    integrityVerified,
  };
}

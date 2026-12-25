const BINARY_DXF_SENTINEL = new Uint8Array([
  0x41, 0x75, 0x74, 0x6f, 0x43, 0x41, 0x44, 0x20, // "AutoCAD "
  0x42, 0x69, 0x6e, 0x61, 0x72, 0x79, 0x20, 0x44, // "Binary D"
  0x58, 0x46, 0x0d, 0x0a, 0x1a, 0x00,             // "XF\r\n\x1a\x00"
]);

const SENTINEL_LENGTH = BINARY_DXF_SENTINEL.length;
const DEFAULT_MAX_GROUPS = 20_000_000;
const DEFAULT_MAX_OUTPUT_CHARS = 256 * 1024 * 1024;
const BATCH_LINE_FLUSH = 16_384;
const MAX_LEADING_COMMENTS = 64;

const HEX_CHARS = "0123456789ABCDEF";

const CODEPAGE_MAP: Readonly<Record<string, string>> = {
  ANSI_874: "windows-874",
  ANSI_932: "shift_jis",
  ANSI_936: "gbk",
  ANSI_949: "euc-kr",
  ANSI_950: "big5",
  ANSI_1250: "windows-1250",
  ANSI_1251: "windows-1251",
  ANSI_1252: "windows-1252",
  ANSI_1253: "windows-1253",
  ANSI_1254: "windows-1254",
  ANSI_1255: "windows-1255",
  ANSI_1256: "windows-1256",
  ANSI_1257: "windows-1257",
  ANSI_1258: "windows-1258",
};

export interface BinaryDxfDecodeOptions {
  readonly maxGroups?: number;
  readonly maxOutputChars?: number;
}

export function isBinaryDxfBytes(bytes: Uint8Array): boolean {
  if (bytes.length < SENTINEL_LENGTH) return false;
  for (let i = 0; i < SENTINEL_LENGTH; i += 1) {
    if (bytes[i] !== BINARY_DXF_SENTINEL[i]) return false;
  }
  return true;
}

function detectGroupCodeWidth(bytes: Uint8Array): 1 | 2 | undefined {
  if (bytes.length < SENTINEL_LENGTH + 2) return undefined;
  const b0 = bytes[SENTINEL_LENGTH];
  const b1 = bytes[SENTINEL_LENGTH + 1];
  // AutoCAD R13+ uses 2-byte little-endian group codes: code 0 is 0x00 0x00, code 999 is 0xE7 0x03.
  if (b0 === 0x00 && b1 === 0x00) return 2;
  if (b0 === 0xe7 && b1 === 0x03) return 2;
  // AutoCAD R10–R12 uses 1-byte group codes (0xFF escapes a 2-byte code):
  // code 0 is 0x00 followed directly by a printable ASCII string (e.g. "SECTION").
  if (b0 === 0x00 && b1 >= 0x20 && b1 < 0x7f) return 1;
  if (
    bytes.length >= SENTINEL_LENGTH + 3
    && b0 === 0xff
    && b1 === 0xe7
    && bytes[SENTINEL_LENGTH + 2] === 0x03
  ) {
    return 1;
  }
  return undefined;
}

function isBinaryChunkCode(code: number): boolean {
  return (code >= 310 && code <= 319) || code === 1004;
}

function isBooleanByteCode(code: number): boolean {
  return code >= 290 && code <= 299;
}

function isInt16Code(code: number): boolean {
  return (
    (code >= 60 && code <= 79)
    || (code >= 170 && code <= 179)
    || (code >= 270 && code <= 289)
    || (code >= 370 && code <= 389)
    || (code >= 400 && code <= 409)
    || (code >= 1060 && code <= 1070)
  );
}

function isInt32Code(code: number): boolean {
  return (
    (code >= 90 && code <= 99)
    || (code >= 420 && code <= 429)
    || (code >= 440 && code <= 459)
    || code === 1071
  );
}

function isInt64Code(code: number): boolean {
  return code >= 160 && code <= 169;
}

function isDoubleCode(code: number): boolean {
  return (
    (code >= 10 && code <= 59)
    || (code >= 110 && code <= 149)
    || (code >= 210 && code <= 239)
    || (code >= 460 && code <= 469)
    || (code >= 1010 && code <= 1059)
  );
}

function bytesToHex(slice: Uint8Array): string {
  let out = "";
  for (let i = 0; i < slice.length; i += 1) {
    const byte = slice[i];
    out += HEX_CHARS[byte >> 4] + HEX_CHARS[byte & 0x0f];
  }
  return out;
}

function sanitizeLine(value: string): string {
  return value.includes("\n") || value.includes("\r") ? value.replace(/[\r\n]+/g, " ") : value;
}

function makeFallbackDecoder(codepage: string): TextDecoder {
  const label = CODEPAGE_MAP[codepage.trim().toUpperCase()] ?? "windows-1252";
  try {
    return new TextDecoder(label);
  } catch {
    return new TextDecoder("windows-1252");
  }
}

interface BinaryGroupResult {
  readonly code: number;
  readonly value: string;
  readonly nextOffset: number;
}

function readBinaryGroup(
  bytes: Uint8Array,
  view: DataView,
  offset: number,
  codeWidth: 1 | 2,
  utf8Decoder: TextDecoder,
  fallbackDecoder: TextDecoder,
): BinaryGroupResult | undefined {
  let pos = offset;
  let code: number;
  if (codeWidth === 1) {
    if (pos + 1 > bytes.length) return undefined;
    code = bytes[pos];
    pos += 1;
    if (code === 255) {
      if (pos + 2 > bytes.length) return undefined;
      code = view.getInt16(pos, true);
      pos += 2;
    }
  } else {
    if (pos + 2 > bytes.length) return undefined;
    code = view.getInt16(pos, true);
    pos += 2;
  }

  if (isBinaryChunkCode(code)) {
    if (pos + 1 > bytes.length) return undefined;
    const chunkLength = bytes[pos];
    pos += 1;
    if (pos + chunkLength > bytes.length) return undefined;
    const value = bytesToHex(bytes.subarray(pos, pos + chunkLength));
    return { code, value, nextOffset: pos + chunkLength };
  }

  if (isBooleanByteCode(code)) {
    if (pos + 1 > bytes.length) return undefined;
    const value = bytes[pos] === 0 ? "0" : "1";
    return { code, value, nextOffset: pos + 1 };
  }

  if (isInt16Code(code)) {
    if (pos + 2 > bytes.length) return undefined;
    const value = String(view.getInt16(pos, true));
    return { code, value, nextOffset: pos + 2 };
  }

  if (isInt32Code(code)) {
    if (pos + 4 > bytes.length) return undefined;
    const value = String(view.getInt32(pos, true));
    return { code, value, nextOffset: pos + 4 };
  }

  if (isInt64Code(code)) {
    if (pos + 8 > bytes.length) return undefined;
    const value = view.getBigInt64(pos, true).toString();
    return { code, value, nextOffset: pos + 8 };
  }

  if (isDoubleCode(code)) {
    if (pos + 8 > bytes.length) return undefined;
    const value = String(view.getFloat64(pos, true));
    return { code, value, nextOffset: pos + 8 };
  }

  const end = bytes.indexOf(0, pos);
  if (end === -1) return undefined;
  const slice = bytes.subarray(pos, end);
  let decoded: string;
  try {
    decoded = utf8Decoder.decode(slice);
  } catch {
    decoded = fallbackDecoder.decode(slice);
  }
  return { code, value: sanitizeLine(decoded), nextOffset: end + 1 };
}

export function probeBinaryDxf(bytes: Uint8Array): boolean {
  if (!isBinaryDxfBytes(bytes)) return false;
  const codeWidth = detectGroupCodeWidth(bytes);
  if (!codeWidth) return false;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const utf8Decoder = new TextDecoder("utf-8", { fatal: true });
  const fallbackDecoder = new TextDecoder("windows-1252");

  let offset = SENTINEL_LENGTH;
  for (let i = 0; i <= MAX_LEADING_COMMENTS; i += 1) {
    const group = readBinaryGroup(bytes, view, offset, codeWidth, utf8Decoder, fallbackDecoder);
    if (!group) return false;
    offset = group.nextOffset;
    if (group.code === 999) continue;
    if (group.code !== 0 || group.value.trim().toUpperCase() !== "SECTION") return false;
    const sectionName = readBinaryGroup(bytes, view, offset, codeWidth, utf8Decoder, fallbackDecoder);
    return Boolean(sectionName && sectionName.code === 2 && sectionName.value.trim().length > 0);
  }
  return false;
}

export function decodeBinaryDxfToAscii(bytes: Uint8Array, options: BinaryDxfDecodeOptions = {}): string {
  if (!isBinaryDxfBytes(bytes)) {
    throw new Error("File does not start with the AutoCAD Binary DXF sentinel.");
  }
  const codeWidth = detectGroupCodeWidth(bytes);
  if (!codeWidth) {
    throw new Error("Invalid or unsupported AutoCAD Binary DXF group code header.");
  }

  const maxGroups = options.maxGroups ?? DEFAULT_MAX_GROUPS;
  const maxOutputChars = options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const utf8Decoder = new TextDecoder("utf-8", { fatal: true });
  let fallbackDecoder = new TextDecoder("windows-1252");

  const chunks: string[] = [];
  const batch: string[] = [];
  let outputChars = 0;
  let groupCount = 0;
  let offset = SENTINEL_LENGTH;
  let hasSection = false;
  let sawEof = false;
  let inHeader = false;
  let pendingHeaderVar = "";

  const flushBatch = () => {
    if (batch.length === 0) return;
    chunks.push(batch.join("\n"));
    batch.length = 0;
  };

  while (offset < bytes.length) {
    groupCount += 1;
    if (groupCount > maxGroups) {
      throw new RangeError("Binary DXF group count exceeds the resource limit.");
    }

    const group = readBinaryGroup(bytes, view, offset, codeWidth, utf8Decoder, fallbackDecoder);
    if (!group) {
      throw new Error("Unexpected end of binary DXF data.");
    }
    offset = group.nextOffset;

    const codeStr = String(group.code);
    outputChars += codeStr.length + group.value.length + 2;
    if (outputChars > maxOutputChars) {
      throw new RangeError("Decoded binary DXF exceeds the resource limit.");
    }

    batch.push(codeStr, group.value);
    if (batch.length >= BATCH_LINE_FLUSH) flushBatch();

    if (group.code === 0) {
      const upper = group.value.trim().toUpperCase();
      if (upper === "SECTION") {
        hasSection = true;
      } else if (upper === "ENDSEC") {
        inHeader = false;
        pendingHeaderVar = "";
      } else if (upper === "EOF") {
        sawEof = true;
        break;
      }
    } else if (group.code === 2 && hasSection && !inHeader && group.value.trim().toUpperCase() === "HEADER") {
      inHeader = true;
    } else if (inHeader && group.code === 9) {
      pendingHeaderVar = group.value.trim().toUpperCase();
    } else if (inHeader && pendingHeaderVar === "$DWGCODEPAGE" && group.code === 3) {
      fallbackDecoder = makeFallbackDecoder(group.value);
      pendingHeaderVar = "";
    } else if (inHeader && pendingHeaderVar) {
      pendingHeaderVar = "";
    }
  }

  if (!hasSection || !sawEof) {
    throw new Error("Incomplete or invalid binary DXF drawing.");
  }

  flushBatch();
  return `${chunks.join("\n")}\n`;
}

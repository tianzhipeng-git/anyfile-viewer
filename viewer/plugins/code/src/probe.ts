import type { ProbeViewerContext, ViewerSupportLevel } from "@anyfile/viewer-protocol";
import { abortError } from "@anyfile/viewer-protocol";

const PROBE_BYTES = 64 * 1024;
const MAX_CONTROL_RATIO = 0.05;
const LEGACY_MULTIBYTE_ENCODINGS = [
  "gb18030",
  "big5",
  "shift_jis",
  "euc-jp",
  "euc-kr",
] as const;

function isUnexpectedControl(code: number): boolean {
  return (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0c && code !== 0x0d)
    || (code >= 0x7f && code <= 0x9f);
}

function isReadableText(text: string): boolean {
  let controlCharacters = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code === 0) return false;
    if (isUnexpectedControl(code)) controlCharacters += 1;
  }
  return controlCharacters / Math.max(text.length, 1) <= MAX_CONTROL_RATIO;
}

function hasAcceptableRawControlRatio(bytes: Uint8Array): boolean {
  let controlBytes = 0;
  for (let index = 0; index < bytes.byteLength; index += 1) {
    const byte = bytes[index];
    if ((byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0c && byte !== 0x0d) || byte === 0x7f) {
      controlBytes += 1;
    }
  }
  return controlBytes / Math.max(bytes.byteLength, 1) <= MAX_CONTROL_RATIO;
}

function tryDecodeStrict(encoding: string, bytes: Uint8Array, stream: boolean): string | undefined {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream });
  } catch {
    return undefined;
  }
}

function detectUtf16Encoding(bytes: Uint8Array, fileSize: number): "utf-16le" | "utf-16be" | undefined {
  if (bytes.byteLength >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return fileSize % 2 === 0 ? "utf-16le" : undefined;
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return fileSize % 2 === 0 ? "utf-16be" : undefined;
    }
  }
  if (fileSize % 2 !== 0 || bytes.byteLength < 4) return undefined;
  let evenZeros = 0;
  let oddZeros = 0;
  for (let index = 0; index < bytes.byteLength; index += 1) {
    if (bytes[index] !== 0) continue;
    if (index % 2 === 0) evenZeros += 1;
    else oddZeros += 1;
  }
  if (evenZeros === 0 && oddZeros > 0) return "utf-16le";
  if (oddZeros === 0 && evenZeros > 0) return "utf-16be";
  return undefined;
}

export async function probeCode(
  { file, signal }: ProbeViewerContext,
): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  if (file.size === 0) return 3;

  const bytes = new Uint8Array(await file.slice(0, PROBE_BYTES).arrayBuffer());
  if (signal.aborted) throw abortError();

  const stream = file.size > bytes.byteLength;
  const hasUtf16Bom = bytes.byteLength >= 2
    && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff));

  if (hasUtf16Bom || bytes.includes(0)) {
    const utf16 = detectUtf16Encoding(bytes, file.size);
    if (!utf16) return 0;
    const decoded = tryDecodeStrict(utf16, bytes, stream);
    return decoded !== undefined && isReadableText(decoded) ? 3 : 0;
  }

  const utf8 = tryDecodeStrict("utf-8", bytes, stream);
  if (utf8 !== undefined) {
    return isReadableText(utf8) ? 3 : 0;
  }

  if (!hasAcceptableRawControlRatio(bytes)) return 0;

  for (const encoding of LEGACY_MULTIBYTE_ENCODINGS) {
    const decoded = tryDecodeStrict(encoding, bytes, stream);
    if (decoded !== undefined && isReadableText(decoded)) return 3;
  }

  const win1252 = tryDecodeStrict("windows-1252", bytes, false);
  return win1252 !== undefined && isReadableText(win1252) ? 3 : 0;
}

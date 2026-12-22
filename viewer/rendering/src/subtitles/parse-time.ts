import { MAX_SUBTITLE_BYTES } from "./types";

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: false });
const UTF16LE_DECODER = new TextDecoder("utf-16le", { fatal: false });
const UTF16BE_DECODER = new TextDecoder("utf-16be", { fatal: false });

export function isBinarySubtitleBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0) return false;
  // MPEG-PS pack start code (VobSub .sub is binary MPEG-PS).
  if (bytes.byteLength >= 4 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0xba) {
    return true;
  }
  // UTF-16 BOM is valid text.
  if (bytes.byteLength >= 2) {
    if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
      return false;
    }
  }
  const sampleLen = Math.min(bytes.byteLength, 8192);
  let controlCount = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i]!;
    if (b === 0x00) return true;
    if (b < 0x09 || (b > 0x0d && b < 0x20)) controlCount += 1;
  }
  return controlCount > sampleLen * 0.05;
}

export function decodeSubtitleBytes(bytes: Uint8Array): string {
  if (bytes.byteLength > MAX_SUBTITLE_BYTES) {
    throw new RangeError(`Subtitle file exceeds ${MAX_SUBTITLE_BYTES} bytes.`);
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return UTF8_DECODER.decode(bytes.subarray(3));
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return UTF16LE_DECODER.decode(bytes.subarray(2));
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return UTF16BE_DECODER.decode(bytes.subarray(2));
  }
  return UTF8_DECODER.decode(bytes);
}

export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Parses HH:MM:SS,mmm / HH:MM:SS.mmm / MM:SS.mmm / H:MM:SS.cc */
export function parseClockTimestamp(raw: string): number | null {
  const trimmed = raw.trim();
  const match = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/.exec(trimmed);
  if (!match) return null;
  const hours = match[1] !== undefined ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const fracRaw = match[4] ?? "";
  if (minutes >= 60 || seconds >= 60) return null;
  const millis = fracRaw.length === 0 ? 0 : Number(fracRaw.padEnd(3, "0"));
  return hours * 3600 + minutes * 60 + seconds + millis / 1000;
}

/** Parses TTML time expressions: HH:MM:SS(.mmm|:ff), 12.5s, 500ms, 1.5m, 1h */
export function parseTtmlTimestamp(raw: string, frameRate = 30): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const metric = /^(\d+(?:\.\d+)?)(h|m|s|ms|f|t)$/.exec(trimmed);
  if (metric) {
    const value = Number(metric[1]);
    if (!Number.isFinite(value) || value < 0) return null;
    switch (metric[2]) {
      case "h": return value * 3600;
      case "m": return value * 60;
      case "s": return value;
      case "ms": return value / 1000;
      case "f": return value / frameRate;
      case "t": return value / 10_000_000;
      default: return null;
    }
  }
  const frameClock = /^(\d{1,3}):(\d{2}):(\d{2}):(\d{2})$/.exec(trimmed);
  if (frameClock) {
    const h = Number(frameClock[1]);
    const m = Number(frameClock[2]);
    const s = Number(frameClock[3]);
    const f = Number(frameClock[4]);
    return h * 3600 + m * 60 + s + f / frameRate;
  }
  return parseClockTimestamp(trimmed);
}

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&amp;/gi, "&");
}

export function cleanMarkupText(raw: string): { text: string; speaker?: string } {
  let speaker: string | undefined;
  const voiceMatch = /<v(?:\.[^>\s]+)*\s+([^>]+)>/i.exec(raw);
  if (voiceMatch?.[1]) {
    speaker = decodeHtmlEntities(voiceMatch[1].trim());
  }
  const text = decodeHtmlEntities(
    raw
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/\{\\[^}]*\}/g, "")
      .replace(/<\/?[^>]+>/g, ""),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .trim();
  return speaker ? { text, speaker } : { text };
}

export function cleanAssText(raw: string): string {
  return raw
    .replace(/\{\\[^}]*\}/g, "")
    .replace(/\\[Nn]/g, "\n")
    .replace(/\\h/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .trim();
}

export function formatSubtitleTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  const mmm = String(ms).padStart(3, "0");
  return `${hh}:${mm}:${ss}.${mmm}`;
}

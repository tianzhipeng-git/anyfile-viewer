export type MagicFamily =
  | "empty"
  | "pdf"
  | "zip"
  | "rar"
  | "7z"
  | "gzip"
  | "zstd"
  | "ole2"
  | "png"
  | "jpeg"
  | "gif"
  | "webp"
  | "bmp"
  | "tiff"
  | "psd"
  | "heic"
  | "avif"
  | "isobmff"
  | "ebml"
  | "riff"
  | "ogg"
  | "flac"
  | "mp3"
  | "sqlite"
  | "dwg"
  | "rtf"
  | "html"
  | "svg"
  | "xml"
  | "json"
  | "text"
  | "binary";

function hasPrefix(bytes: Uint8Array, prefix: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[offset + i] !== prefix[i]) return false;
  }
  return true;
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  if (bytes.length < offset + length) return "";
  let out = "";
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(bytes[offset + i]);
  return out;
}

function isLikelyText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  let control = 0;
  for (const byte of bytes) {
    if (byte === 0) return false;
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20)) control += 1;
  }
  return control / bytes.length < 0.05;
}

/** Classifies a file's leading bytes into a closed, privacy-safe container family enum. */
export function sniffMagicFamily(bytes: Uint8Array, fileSize: number = bytes.length): MagicFamily {
  if (fileSize === 0 || bytes.length === 0) return "empty";

  if (asciiAt(bytes, 0, 5) === "%PDF-") return "pdf";
  if (hasPrefix(bytes, [0x50, 0x4b, 0x03, 0x04]) || hasPrefix(bytes, [0x50, 0x4b, 0x05, 0x06]) || hasPrefix(bytes, [0x50, 0x4b, 0x07, 0x08])) return "zip";
  if (hasPrefix(bytes, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) return "rar";
  if (hasPrefix(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return "7z";
  if (hasPrefix(bytes, [0x1f, 0x8b])) return "gzip";
  if (hasPrefix(bytes, [0x28, 0xb5, 0x2f, 0xfd])) return "zstd";
  if (hasPrefix(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return "ole2";
  if (hasPrefix(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (hasPrefix(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (asciiAt(bytes, 0, 6) === "GIF87a" || asciiAt(bytes, 0, 6) === "GIF89a") return "gif";
  if (asciiAt(bytes, 0, 4) === "RIFF") return asciiAt(bytes, 8, 4) === "WEBP" ? "webp" : "riff";
  if (asciiAt(bytes, 0, 2) === "BM") return "bmp";
  if (
    hasPrefix(bytes, [0x49, 0x49, 0x2a, 0x00]) || hasPrefix(bytes, [0x4d, 0x4d, 0x00, 0x2a])
    || hasPrefix(bytes, [0x49, 0x49, 0x2b, 0x00]) || hasPrefix(bytes, [0x4d, 0x4d, 0x00, 0x2b])
  ) return "tiff";
  if (asciiAt(bytes, 0, 4) === "8BPS") return "psd";
  if (asciiAt(bytes, 4, 4) === "ftyp") {
    const brand = asciiAt(bytes, 8, 4);
    if (brand === "avif" || brand === "avis") return "avif";
    if (brand === "heic" || brand === "heix" || brand === "hevc" || brand === "hevx" || brand === "mif1" || brand === "msf1") return "heic";
    return "isobmff";
  }
  if (hasPrefix(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return "ebml";
  if (asciiAt(bytes, 0, 4) === "OggS") return "ogg";
  if (asciiAt(bytes, 0, 4) === "fLaC") return "flac";
  if (asciiAt(bytes, 0, 3) === "ID3" || (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return "mp3";
  if (asciiAt(bytes, 0, 16) === "SQLite format 3\0") return "sqlite";
  if (/^AC10\d\d$/.test(asciiAt(bytes, 0, 6))) return "dwg";
  if (asciiAt(bytes, 0, 5) === "{\\rtf") return "rtf";

  if (isLikelyText(bytes)) {
    const sample = new TextDecoder("utf-8", { fatal: false }).decode(bytes).replace(/^\uFEFF/, "").trimStart().toLowerCase();
    if (sample.startsWith("<!doctype html") || sample.startsWith("<html")) return "html";
    if (sample.startsWith("<svg") || (sample.startsWith("<?xml") && sample.includes("<svg"))) return "svg";
    if (sample.startsWith("<?xml")) return "xml";
    if (sample.startsWith("{") || sample.startsWith("[")) return "json";
    return "text";
  }

  return "binary";
}

export async function detectFileMagic(file: File, signal?: AbortSignal): Promise<MagicFamily> {
  if (file.size === 0) return "empty";
  try {
    const buffer = await file.slice(0, 64).arrayBuffer();
    if (signal?.aborted) return "binary";
    return sniffMagicFamily(new Uint8Array(buffer), file.size);
  } catch {
    return "binary";
  }
}

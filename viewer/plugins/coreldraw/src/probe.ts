import { readBlob, type ProbeViewerContext, type ViewerSupportLevel } from "@anyfile/viewer-protocol";

const HEAD_PROBE_BYTES = 64 * 1024;
const TAIL_PROBE_BYTES = 128 * 1024;
const CDR_EXTENSIONS = new Set(["cdr", "cdt"]);
const ZIP_CDR_MARKERS = ["content/riffdata.cdr", "content/root.dat"] as const;

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  if (bytes.length < offset + length) return "";
  let out = "";
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[offset + i]!);
  return out;
}

/** Matches RIFF-based CorelDRAW v3–v13 (`RIFF....CDR<ver>`). */
export function matchesRiffCdrHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  if (ascii(bytes, 0, 4) !== "RIFF") return false;
  if (ascii(bytes, 8, 3).toUpperCase() !== "CDR") return false;
  const ver = bytes[11]!;
  return ver === 0x20 || (ver >= 0x31 && ver <= 0x39) || (ver >= 0x41 && ver <= 0x5a);
}

/** Matches RIFF/RIFX Corel Presentation Exchange (`RIFF....CMX.` or `RIFX....CMX.`). */
export function matchesCmxHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const tag = ascii(bytes, 0, 4);
  if (tag !== "RIFF" && tag !== "RIFX") return false;
  return ascii(bytes, 8, 3).toUpperCase() === "CMX";
}

/** Matches legacy Waldo CorelDRAW v1–v2 (`WL`). Caller must require `.cdr` extension. */
export function matchesWaldoHeader(bytes: Uint8Array): boolean {
  return bytes.length >= 16 && bytes[0] === 0x57 && bytes[1] === 0x4c;
}

function isZipHeader(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

function matchesCdrZipEntryName(name: string): boolean {
  const normalized = name.replace(/\\/g, "/").toLowerCase();
  return ZIP_CDR_MARKERS.some((marker) => normalized === marker);
}

/** Scans ZIP local file headers in a prefix buffer for CorelDRAW X4+ stream names. */
function hasCdrMarkerInLocalHeaders(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let offset = 0;
  let scanned = 0;
  while (offset + 30 <= bytes.length && scanned < 64) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    const flags = view.getUint16(offset + 6, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const nameEnd = nameStart + nameLength;
    if (nameEnd > bytes.length) break;
    if (matchesCdrZipEntryName(decoder.decode(bytes.subarray(nameStart, nameEnd)))) return true;
    // Stop walking local headers if data descriptor bit is set (size unknown here)
    if ((flags & 0x0008) !== 0 || compressedSize === 0xffffffff) break;
    const next = nameEnd + extraLength + compressedSize;
    if (next <= offset) break;
    offset = next;
    scanned++;
  }
  return false;
}

/** Scans ZIP central directory records in a tail buffer for CorelDRAW X4+ stream names. */
function hasCdrMarkerInCentralDirectory(tail: Uint8Array): boolean {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let eocd = -1;
  for (let i = tail.length - 22; i >= Math.max(0, tail.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return false;
  const cdSize = view.getUint32(eocd + 12, true);
  const cdStart = eocd - cdSize;
  if (cdStart < 0) return false;
  let offset = cdStart;
  let scanned = 0;
  while (offset + 46 <= eocd && scanned < 512) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const nameStart = offset + 46;
    const nameEnd = nameStart + nameLength;
    if (nameEnd > eocd) break;
    if (matchesCdrZipEntryName(decoder.decode(tail.subarray(nameStart, nameEnd)))) return true;
    offset = nameEnd + extraLength + commentLength;
    scanned++;
  }
  return false;
}

export async function probeCorelDraw({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  signal.throwIfAborted();
  if (file.size < 12) return 0;
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const head = new Uint8Array(await readBlob(file.slice(0, Math.min(file.size, 32)), signal));
  signal.throwIfAborted();

  if (matchesRiffCdrHeader(head)) {
    return CDR_EXTENSIONS.has(extension) ? 4 : 3;
  }
  if (matchesCmxHeader(head)) {
    return extension === "cmx" ? 4 : 3;
  }
  if (CDR_EXTENSIONS.has(extension) && matchesWaldoHeader(head)) {
    return 3;
  }
  if (isZipHeader(head) && CDR_EXTENSIONS.has(extension)) {
    const prefix = new Uint8Array(await readBlob(file.slice(0, Math.min(file.size, HEAD_PROBE_BYTES)), signal));
    signal.throwIfAborted();
    if (hasCdrMarkerInLocalHeaders(prefix)) return 4;
    if (file.size > HEAD_PROBE_BYTES) {
      const tailStart = Math.max(0, file.size - TAIL_PROBE_BYTES);
      const tail = new Uint8Array(await readBlob(file.slice(tailStart, file.size), signal));
      signal.throwIfAborted();
      if (hasCdrMarkerInCentralDirectory(tail)) return 4;
    } else if (hasCdrMarkerInCentralDirectory(prefix)) {
      return 4;
    }
  }
  return 0;
}

import { abortError, type ProbeViewerContext, type ViewerSupportLevel } from "@anyfile/viewer-protocol";

import { MAX_TORRENT_BYTES } from "./parse";

/** Bounded head window: the top-level bencode dictionary starts at byte 0. */
export const TORRENT_PROBE_BYTES = 64 * 1024;
const MAX_KEY_BYTES = 64;

type ScanState = { offset: number };

function isDigit(byte: number) {
  return byte >= 0x30 && byte <= 0x39;
}

/** Reads a bencode byte-string length prefix (`<digits>:`) and leaves the offset after `:`. */
function readLength(bytes: Uint8Array, state: ScanState): number | undefined {
  let length = 0;
  let digits = 0;
  while (state.offset < bytes.length && isDigit(bytes[state.offset])) {
    length = length * 10 + (bytes[state.offset] - 0x30);
    digits += 1;
    state.offset += 1;
  }
  if (digits === 0 || state.offset >= bytes.length || bytes[state.offset] !== 0x3a) return undefined;
  state.offset += 1;
  return length;
}

/** Skips one bencode value inside the window; returns false when the value runs past the window. */
function skipValue(bytes: Uint8Array, state: ScanState, depth: number): boolean {
  if (depth > 64 || state.offset >= bytes.length) return false;
  const byte = bytes[state.offset];
  if (byte === 0x69 /* i */) {
    while (state.offset < bytes.length && bytes[state.offset] !== 0x65 /* e */) state.offset += 1;
    if (state.offset >= bytes.length) return false;
    state.offset += 1;
    return true;
  }
  if (byte === 0x6c /* l */ || byte === 0x64 /* d */) {
    state.offset += 1;
    while (state.offset < bytes.length && bytes[state.offset] !== 0x65) {
      if (byte === 0x64) {
        const keyLength = readLength(bytes, state);
        if (keyLength === undefined || state.offset + keyLength > bytes.length) return false;
        state.offset += keyLength;
      }
      if (!skipValue(bytes, state, depth + 1)) return false;
    }
    if (state.offset >= bytes.length) return false;
    state.offset += 1;
    return true;
  }
  if (isDigit(byte)) {
    const length = readLength(bytes, state);
    if (length === undefined || state.offset + length > bytes.length) return false;
    state.offset += length;
    return true;
  }
  return false;
}

/** Collects the top-level dictionary keys visible inside the bounded head window. */
function scanTopLevelKeys(bytes: Uint8Array): Set<string> {
  const keys = new Set<string>();
  const state: ScanState = { offset: 0 };
  if (bytes[0] !== 0x64 /* d */) return keys;
  state.offset = 1;
  while (state.offset < bytes.length && bytes[state.offset] !== 0x65) {
    const keyLength = readLength(bytes, state);
    if (keyLength === undefined || keyLength > MAX_KEY_BYTES || state.offset + keyLength > bytes.length) break;
    const key = new TextDecoder().decode(bytes.subarray(state.offset, state.offset + keyLength));
    state.offset += keyLength;
    if (!skipValue(bytes, state, 0)) break;
    keys.add(key);
  }
  return keys;
}

/** Content probe: a bencode top-level dictionary carrying the required `info` metainfo dict. */
export async function probeTorrent({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  if (file.size < 4 || file.size > MAX_TORRENT_BYTES) return 0;
  try {
    const head = new Uint8Array(await file.slice(0, Math.min(TORRENT_PROBE_BYTES, file.size)).arrayBuffer());
    if (signal.aborted) throw abortError();
    return scanTopLevelKeys(head).has("info") ? 3 : 0;
  } catch {
    if (signal.aborted) throw abortError();
    return 0;
  }
}

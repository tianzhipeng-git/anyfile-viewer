import { abortError, readBlob, type ProbeViewerContext, type ViewerSupportLevel } from "@anyfile/viewer-protocol";

/** One FITS structural block is 2880 bytes and always holds at least a header's first card. */
export const FITS_BLOCK_BYTES = 2880;
/** Probe reads at most this many leading bytes when a header spans several blocks. */
const PROBE_MAX_BYTES = 64 * 1024;

function containsEndCard(bytes: Uint8Array): boolean {
  let text = "";
  for (let index = 0; index < bytes.byteLength; index += 1) text += String.fromCharCode(bytes[index]);
  for (let offset = 0; offset + 80 <= text.length; offset += 80) {
    if (text.slice(offset, offset + 8).trim() === "END") return true;
  }
  return false;
}

function startsWithPrimaryCard(bytes: Uint8Array): boolean {
  let first = "";
  for (let index = 0; index < Math.min(bytes.byteLength, 40); index += 1) first += String.fromCharCode(bytes[index]);
  // The primary HDU must begin with the SIMPLE keyword and the standard `= T` logical value.
  return /^SIMPLE\s*=\s*T\b/.test(first);
}

export async function probeFits({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  if (file.size < FITS_BLOCK_BYTES) return 0;
  try {
    const first = await readBlob(file.slice(0, Math.min(FITS_BLOCK_BYTES, file.size)), signal);
    if (!startsWithPrimaryCard(first) || containsEndCard(first)) return startsWithPrimaryCard(first) ? 3 : 0;
    // A header can span several 2880-byte blocks; read a bounded window to find its END card.
    const scan = await readBlob(file.slice(0, Math.min(PROBE_MAX_BYTES, file.size)), signal);
    return containsEndCard(scan) ? 3 : 0;
  } catch {
    if (signal.aborted) throw abortError();
    return 0;
  }
}

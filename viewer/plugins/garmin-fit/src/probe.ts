import { abortError, readBlob, type ProbeViewerContext, type ViewerSupportLevel } from "@anyfile/viewer-protocol";

/** The FIT file header is 12 or 14 bytes and ends with the `.FIT` signature. */
export const FIT_PROBE_BYTES = 14;

export async function probeGarminFit({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  if (file.size < FIT_PROBE_BYTES) return 0;
  try {
    const head = await readBlob(file.slice(0, FIT_PROBE_BYTES), signal);
    if (head.byteLength < FIT_PROBE_BYTES) return 0;
    const headerSize = head[0];
    if (headerSize !== 12 && headerSize !== 14) return 0;
    if (String.fromCharCode(head[8], head[9], head[10], head[11]) !== ".FIT") return 0;
    const dataSize = ((head[4] | (head[5] << 8) | (head[6] << 16) | (head[7] << 24)) >>> 0);
    if (dataSize === 0) return file.size > headerSize ? 3 : 0;
    // Data section plus the two trailing CRC bytes must fit inside the file.
    return headerSize + dataSize + 2 <= file.size ? 3 : 0;
  } catch {
    if (signal.aborted) throw abortError();
    return 0;
  }
}

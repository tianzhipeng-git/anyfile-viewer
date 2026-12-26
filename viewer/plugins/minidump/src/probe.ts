import { abortError, readBlob, type ProbeViewerContext, type ViewerSupportLevel } from "@anyfile/viewer-protocol";

/** Size of MINIDUMP_HEADER; the `MDMP` signature and stream directory start live in it. */
export const MINIDUMP_HEADER_BYTES = 32;
const MAX_PROBE_STREAMS = 256;
const DIRECTORY_ENTRY_BYTES = 12;

export async function probeMinidump({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  if (file.size < MINIDUMP_HEADER_BYTES) return 0;
  try {
    const head = await readBlob(file.slice(0, MINIDUMP_HEADER_BYTES), signal);
    if (head.byteLength < MINIDUMP_HEADER_BYTES) return 0;
    if (String.fromCharCode(head[0], head[1], head[2], head[3]) !== "MDMP") return 0;
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const streamCount = view.getUint32(8, true);
    const directoryRva = view.getUint32(12, true);
    if (streamCount === 0 || streamCount > MAX_PROBE_STREAMS) return 0;
    // The stream directory must be inside the file; only its bounds are checked, never the streams themselves.
    const directoryEnd = directoryRva + streamCount * DIRECTORY_ENTRY_BYTES;
    return directoryRva >= MINIDUMP_HEADER_BYTES && directoryEnd <= file.size ? 3 : 0;
  } catch {
    if (signal.aborted) throw abortError();
    return 0;
  }
}

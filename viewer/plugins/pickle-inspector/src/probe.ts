import { abortError, type ProbeViewerContext, type ViewerSupportLevel } from "@anyfile/viewer-protocol";

import { scanPickleBytes } from "./scanner";

/** Reads a bounded head to confirm a pickle opcode stream or a ZIP checkpoint. */
export const PICKLE_PROBE_BYTES = 64 * 1024;

function containsDataPkl(bytes: Uint8Array): boolean {
  const needle = "data.pkl";
  outer: for (let start = 0; start + needle.length <= bytes.length; start += 1) {
    for (let index = 0; index < needle.length; index += 1) {
      if (bytes[start + index] !== needle.charCodeAt(index)) continue outer;
    }
    return true;
  }
  return false;
}

export async function probePickleInspector({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  if (file.size < 2) return 0;
  try {
    const head = new Uint8Array(await file.slice(0, Math.min(PICKLE_PROBE_BYTES, file.size)).arrayBuffer());
    if (signal.aborted) throw abortError();
    if (head[0] === 0x50 && head[1] === 0x4b) return containsDataPkl(head) ? 2 : 0;
    if (head[0] === 0x80 && head[1] >= 2 && head[1] <= 5) return 2;
    const scan = await scanPickleBytes(
      { size: head.byteLength, async read(start, length) { return head.slice(start, start + length); } },
      signal,
    );
    return scan.opcodeCount > 0 && (scan.complete || scan.protocol > 0) ? 2 : 0;
  } catch {
    if (signal.aborted) throw abortError();
    return 0;
  }
}

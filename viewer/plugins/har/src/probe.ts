import { abortError, type ProbeViewerContext, type ViewerSupportLevel } from "@anyfile/viewer-protocol";

import { MAX_HAR_BYTES } from "./parse";

/** Bounded head/tail window: HAR documents are JSON, the `log` object sits at the top level. */
export const HAR_PROBE_BYTES = 256 * 1024;
const LOG_PATTERN = /"log"\s*:\s*\{/;
const ENTRIES_PATTERN = /"entries"\s*:\s*\[/;

function skipUtf8Continuation(bytes: Uint8Array): Uint8Array {
  let offset = 0;
  while (offset < 3 && offset < bytes.length && (bytes[offset] & 0xc0) === 0x80) offset += 1;
  return offset > 0 ? bytes.subarray(offset) : bytes;
}

/** Content probe: confirms the top-level `log` object (and its `entries` array) of a HAR document. */
export async function probeHar({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  if (file.size < 2 || file.size > MAX_HAR_BYTES) return 0;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const headLen = Math.min(HAR_PROBE_BYTES, file.size);
    const headBytes = new Uint8Array(await file.slice(0, headLen).arrayBuffer());
    const headText = decoder.decode(headBytes, { stream: headLen < file.size });
    if (signal.aborted) throw abortError();
    if (!headText.trimStart().startsWith("{")) return 0;
    if (!LOG_PATTERN.test(headText)) return 0;
    if (ENTRIES_PATTERN.test(headText)) return 3;

    if (headLen >= file.size) return 0;
    const tailStart = Math.max(headLen, file.size - HAR_PROBE_BYTES);
    const tailBytes = new Uint8Array(await file.slice(tailStart, file.size).arrayBuffer());
    if (signal.aborted) throw abortError();
    const tailText = new TextDecoder("utf-8", { fatal: true }).decode(skipUtf8Continuation(tailBytes));
    return ENTRIES_PATTERN.test(tailText) ? 3 : 0;
  } catch {
    if (signal.aborted) throw abortError();
    return 0;
  }
}

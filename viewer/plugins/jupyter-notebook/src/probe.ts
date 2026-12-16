import { abortError, type ProbeViewerContext, type ViewerSupportLevel } from "@anyfile/viewer-protocol";

import { MAX_NOTEBOOK_BYTES } from "./parser";

/** Bounded head/tail window: notebooks are JSON documents, `nbformat` and `cells` sit at the top level. */
export const NOTEBOOK_PROBE_BYTES = 128 * 1024;
const NBFORMAT_PATTERN = /"nbformat"\s*:\s*\d+/;
const CELLS_PATTERN = /"cells"\s*:\s*\[/;

function skipUtf8Continuation(bytes: Uint8Array): Uint8Array {
  let offset = 0;
  while (offset < 3 && offset < bytes.length && (bytes[offset] & 0xc0) === 0x80) offset += 1;
  return offset > 0 ? bytes.subarray(offset) : bytes;
}

/** Content probe: confirms the top-level `nbformat` number and `cells` array of a notebook. */
export async function probeNotebook({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  if (file.size < 2 || file.size > MAX_NOTEBOOK_BYTES) return 0;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const headLen = Math.min(NOTEBOOK_PROBE_BYTES, file.size);
    const headBytes = new Uint8Array(await file.slice(0, headLen).arrayBuffer());
    const headText = decoder.decode(headBytes, { stream: headLen < file.size });
    if (signal.aborted) throw abortError();
    if (!headText.trimStart().startsWith("{")) return 0;
    const sawFormat = NBFORMAT_PATTERN.test(headText);
    const sawCells = CELLS_PATTERN.test(headText);
    if (sawFormat && sawCells) return 3;
    if (headLen >= file.size) return 0;

    const tailStart = Math.max(headLen, file.size - NOTEBOOK_PROBE_BYTES);
    const tailBytes = new Uint8Array(await file.slice(tailStart, file.size).arrayBuffer());
    if (signal.aborted) throw abortError();
    const tailText = new TextDecoder("utf-8", { fatal: true }).decode(skipUtf8Continuation(tailBytes));
    if ((sawFormat || NBFORMAT_PATTERN.test(tailText)) && (sawCells || CELLS_PATTERN.test(tailText))) return 3;
    return 0;
  } catch {
    if (signal.aborted) throw abortError();
    return 0;
  }
}

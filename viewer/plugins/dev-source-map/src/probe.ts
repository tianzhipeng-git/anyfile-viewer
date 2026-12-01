import { readFileRange } from "@anyfile/dev-binary-core";
import type { ProbeViewerContext, ViewerSupportLevel } from "@anyfile/viewer-protocol";

const PROBE_WINDOW_BYTES = 128 * 1024;
const MAX_FILE_BYTES = 128 * 1024 * 1024;
const PATTERN_OVERLAP = 256;

function skipUtf8Continuation(bytes: Uint8Array): Uint8Array {
  let offset = 0;
  while (offset < 3 && offset < bytes.length && (bytes[offset] & 0xc0) === 0x80) offset += 1;
  return offset > 0 ? bytes.subarray(offset) : bytes;
}

export async function probeDevSourceMap({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw new DOMException("__anyfile_dev_source_map_probe_v1__: aborted", "AbortError");
  if (file.size < 2 || file.size > MAX_FILE_BYTES) return 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    const headLen = Math.min(PROBE_WINDOW_BYTES, file.size);
    const headBytes = await readFileRange(file, signal, 0, headLen);
    const headText = decoder.decode(headBytes, { stream: headLen < file.size });
    if (!headText.trimStart().startsWith("{")) return 0;
    let sawVersion = /"version"\s*:\s*3\s*[,}]/.test(headText);
    let sawContent = /"(?:mappings|sections)"\s*:/.test(headText);
    if (sawVersion && sawContent) return 3;
    if (headLen >= file.size) return 0;

    const tailStart = Math.max(headLen, file.size - PROBE_WINDOW_BYTES);
    const tailBytes = await readFileRange(file, signal, tailStart, file.size - tailStart);
    const tailText =
      tailStart === headLen
        ? headText.slice(-PATTERN_OVERLAP) + decoder.decode(tailBytes)
        : new TextDecoder("utf-8", { fatal: true }).decode(skipUtf8Continuation(tailBytes));
    sawVersion ||= /"version"\s*:\s*3\s*[,}]/.test(tailText);
    sawContent ||= /"(?:mappings|sections)"\s*:/.test(tailText);
    return sawVersion && sawContent ? 3 : 0;
  } catch {
    if (signal.aborted) throw new DOMException("__anyfile_dev_source_map_probe_v1__: aborted", "AbortError");
    return 0;
  }
}

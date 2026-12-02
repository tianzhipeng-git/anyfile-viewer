import { readFileRange } from "@anyfile/dev-binary-core";
import type { ProbeViewerContext, ViewerSupportLevel } from "@anyfile/viewer-protocol";

const PROBE_WINDOW_BYTES = 128 * 1024;
const MAX_FILE_BYTES = 128 * 1024 * 1024;
const PATTERN_OVERLAP = 256;
const VERSION_PATTERN = /"version"\s*:\s*3\s*[,}]/;
const CONTENT_PATTERN = /"(?:mappings|sections)"\s*:/;
const MAP_ARRAY_KEY_PATTERN = /"(?:sources|sourcesContent|names|ignoreList)"\s*:\s*\[/;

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
    let sawVersion = VERSION_PATTERN.test(headText);
    let sawContent = CONTENT_PATTERN.test(headText);
    if (sawVersion && sawContent) return 3;
    if (headLen >= file.size) return 0;

    let sawMapArray = MAP_ARRAY_KEY_PATTERN.test(headText);
    const tailStart = Math.max(headLen, file.size - PROBE_WINDOW_BYTES);
    const tailBytes = await readFileRange(file, signal, tailStart, file.size - tailStart);
    const tailText =
      tailStart === headLen
        ? headText.slice(-PATTERN_OVERLAP) + decoder.decode(tailBytes)
        : new TextDecoder("utf-8", { fatal: true }).decode(skipUtf8Continuation(tailBytes));
    sawVersion ||= VERSION_PATTERN.test(tailText);
    sawContent ||= CONTENT_PATTERN.test(tailText);
    if (sawVersion && sawContent) return 3;
    if (tailStart > headLen) {
      sawMapArray ||= MAP_ARRAY_KEY_PATTERN.test(tailText);
      if (sawVersion && sawMapArray && tailText.trimEnd().endsWith("}")) return 3;
    }
    return 0;
  } catch {
    if (signal.aborted) throw new DOMException("__anyfile_dev_source_map_probe_v1__: aborted", "AbortError");
    return 0;
  }
}

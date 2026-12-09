import type { ProbeViewerContext, ViewerSupportLevel } from "@anyfile/viewer-protocol";
import { abortError } from "@anyfile/viewer-protocol";

export const PROBE_BYTES = 64 * 1024;
/**
 * Shared text/tabular formats (.jsonl/.ndjson/.csv/.tsv/.txt) automatically
 * route to the streaming large-log viewer once they reach this size threshold,
 * while smaller files stay on Excel / DuckDB / Code viewers (with this viewer
 * remaining available in the viewer switcher at level 2).
 */
export const LARGE_FILE_AUTO_ROUTE_BYTES = 16 * 1024 * 1024;

const MAX_CONTROL_RATIO = 0.05;

const DEDICATED_EXTENSIONS = [".log", ".syslog", ".err", ".trace", ".ldjson"] as const;
const SHARED_EXTENSIONS = [".jsonl", ".ndjson", ".csv", ".tsv", ".txt"] as const;

function hasExtension(name: string, extensions: readonly string[]): boolean {
  return extensions.some((ext) => name.endsWith(ext));
}

function isBinarySample(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0) return false;
  let controlCount = 0;
  for (let i = 0; i < bytes.byteLength; i += 1) {
    const b = bytes[i];
    if (b === 0) return true;
    if ((b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0c && b !== 0x0d) || b === 0x7f) {
      controlCount += 1;
    }
  }
  return controlCount / bytes.byteLength > MAX_CONTROL_RATIO;
}

export async function probeLargeLog(
  { file, signal }: ProbeViewerContext,
): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  const lowerName = file.name.toLowerCase();
  const isDedicated = hasExtension(lowerName, DEDICATED_EXTENSIONS);
  const isShared = !isDedicated && hasExtension(lowerName, SHARED_EXTENSIONS);
  if (!isDedicated && !isShared) return 0;

  if (file.size > 0) {
    const sample = new Uint8Array(await file.slice(0, PROBE_BYTES).arrayBuffer());
    if (signal.aborted) throw abortError();
    if (isBinarySample(sample)) return 0;
  }

  if (isDedicated) return 4;
  return file.size >= LARGE_FILE_AUTO_ROUTE_BYTES ? 4 : 2;
}

import type { ProbeViewerContext, ViewerSupportLevel } from "@anyfile/viewer-protocol";

import { isBinaryDxfBytes, probeBinaryDxf } from "./binary-dxf";
import { CAD_PROBE_BYTES, decodeDxfText } from "./read";
import { abortError } from "@anyfile/viewer-protocol";

export async function probeCad2d(
  { file, signal }: ProbeViewerContext,
): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  if (file.size === 0) return 0;
  const bytes = new Uint8Array(await file.slice(0, CAD_PROBE_BYTES).arrayBuffer());
  if (signal.aborted) throw abortError();
  if (isBinaryDxfBytes(bytes)) {
    return probeBinaryDxf(bytes) ? 3 : 0;
  }
  if (bytes.includes(0)) return 0;
  const source = decodeDxfText(bytes).replace(/^\uFEFF/, "");
  return /(?:^|\r?\n)\s*0\s*\r?\n\s*SECTION\b/i.test(source) ? 3 : 0;
}

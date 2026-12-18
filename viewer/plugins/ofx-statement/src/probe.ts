import { abortError, type ProbeViewerContext, type ViewerSupportLevel } from "@anyfile/viewer-protocol";

import { MAX_OFX_BYTES } from "./parser";

/** The OFX header block or the `<OFX>` root sits at the start of every export. */
export const OFX_PROBE_BYTES = 64 * 1024;
const HEADER_MARKER = /(?:^|[\r\n])\s*(?:OFXHEADER\s*[:=]|DATA\s*[:=]\s*OFXSGML)|<\?OFX\b/i;
const MESSAGE_SET = /<(?:SIGNONMSGSRSV1|BANKMSGSRSV1|CREDITCARDMSGSRSV1|INVSTMTMSGSRSV1)\b/i;

/** Content probe: confirms the `<OFX>` root plus an OFX header or a standard message set. */
export async function probeOfxStatement({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  if (file.size < 16 || file.size > MAX_OFX_BYTES) return 0;
  try {
    const headBytes = new Uint8Array(await file.slice(0, Math.min(OFX_PROBE_BYTES, file.size)).arrayBuffer());
    if (signal.aborted) throw abortError();
    const head = new TextDecoder("utf-8").decode(headBytes);
    if (!/<OFX[\s>]/i.test(head)) return 0;
    return HEADER_MARKER.test(head) || MESSAGE_SET.test(head) ? 3 : 0;
  } catch {
    if (signal.aborted) throw abortError();
    return 0;
  }
}

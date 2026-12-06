import type { ProbeViewerContext, ViewerSupportLevel } from "@anyfile/viewer-protocol";

import { inspectInsta360File } from "./inspection";

export async function probeInsta360(context: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (context.signal.aborted) {
    throw new DOMException("Operation aborted.", "AbortError");
  }
  return await inspectInsta360File(context) ? 3 : 0;
}

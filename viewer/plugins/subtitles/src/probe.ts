import {
  readBlob,
  type ProbeViewerContext,
  type ViewerSupportLevel,
} from "@anyfile/viewer-protocol";
import {
  detectSubtitleFormat,
  SUBTITLE_PROBE_BYTES,
} from "@anyfile/viewer-rendering/subtitles";

export async function probeSubtitle({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (file.size === 0) return 0;
  const head = await readBlob(file.slice(0, Math.min(file.size, SUBTITLE_PROBE_BYTES)), signal);
  const detected = detectSubtitleFormat(head, file.name);
  return detected ? 4 : 0;
}

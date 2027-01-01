import { locateIsoBmffMoov, readSparseIsoBmffMoov } from "@anyfile/media-extract/iso-bmff-sparse";
import { readBlob, type ProbeViewerContext } from "@anyfile/viewer-protocol";

import { inspectIsoBmff } from "./iso-bmff";
import { readVideoProbeSlices, VIDEO_PROBE_TAIL_BYTES, type VideoProbeSlices } from "./read-blob";
import type { VideoContainer, VideoFileInspection } from "./types";
import { inspectWebm } from "./webm";

const ISO_EXTENSIONS = new Set(["mp4", "m4v", "mov", "qt", "3gp", "3g2", "lrv", "lrf"]);
/** The probe reads a whole `moov` only when it fits the tail window; larger sample tables are read sparsely. */
const MAX_FULL_MOOV_BYTES = VIDEO_PROBE_TAIL_BYTES;

function extensionOf(fileName: string) {
  const index = fileName.lastIndexOf(".");
  return index < 0 ? "" : fileName.slice(index + 1).toLowerCase();
}

/** `.lrv` (GoPro/DJI proxy videos) and `.lrf` (DJI low-resolution proxies) may be either an MP4 or a QuickTime container. */
function expectedContainers(extension: string): readonly VideoContainer[] | undefined {
  if (extension === "webm") return ["WebM"];
  if (extension === "mov" || extension === "qt") return ["QuickTime"];
  if (extension === "3gp" || extension === "3g2") return ["3GPP"];
  if (extension === "mp4" || extension === "m4v") return ["MP4"];
  if (extension === "lrv" || extension === "lrf") return ["MP4", "QuickTime"];
  return undefined;
}

/** Long recordings keep a `moov` with multi-megabyte sample tables, so it never fits the fixed head/tail slices. */
async function inspectLargeIsoBmff(
  file: File,
  slices: VideoProbeSlices,
  signal: AbortSignal,
): Promise<VideoFileInspection | undefined> {
  const moov = await locateIsoBmffMoov(file, slices.head, signal);
  if (!moov) return undefined;
  const moovBytes = moov.end <= slices.head.length
    ? slices.head.subarray(moov.start, moov.end)
    : moov.size <= MAX_FULL_MOOV_BYTES
      ? await readBlob(file.slice(moov.start, moov.end), signal)
      : await readSparseIsoBmffMoov(file, moov, signal);
  return moovBytes ? inspectIsoBmff({ head: slices.head, tail: moovBytes, tailOffset: moov.start }) : undefined;
}

export async function inspectVideoFile(
  { file, signal }: ProbeViewerContext,
): Promise<VideoFileInspection | undefined> {
  if (file.size === 0) return undefined;
  const extension = extensionOf(file.name);
  const expected = expectedContainers(extension);
  if (!expected) return undefined;
  const slices = await readVideoProbeSlices(file, signal);
  const inspection = extension === "webm"
    ? inspectWebm(slices.head)
    : ISO_EXTENSIONS.has(extension)
      ? inspectIsoBmff(slices) ?? await inspectLargeIsoBmff(file, slices, signal)
      : undefined;
  return inspection && expected.includes(inspection.container) ? inspection : undefined;
}

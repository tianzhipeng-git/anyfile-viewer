import {
  inspectIsoBmff,
  locateIsoBmffMoov,
  readSparseIsoBmffMoov,
  type VideoFileInspection,
} from "@anyfile/browser-video-viewer/container-inspection";
import { readBlob } from "@anyfile/viewer-protocol";

const HEADER_BYTES = 64 * 1024;
/** Long recordings keep multi-megabyte sample tables in `moov`; above this size only the track headers are read. */
const MAX_FULL_MOOV_BYTES = 2 * 1024 * 1024;

export interface GoProMaxVideoInspection {
  readonly kind: "video";
  readonly device: "MAX" | "MAX2";
  readonly width: 4096 | 5952;
  readonly height: 1344 | 1920;
  readonly media: VideoFileInspection;
}

function ascii(bytes: Uint8Array, offset: number, length = 4) {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function supportedLayout(media: VideoFileInspection) {
  if (media.container !== "MP4" || media.videoTracks.length !== 2) return undefined;
  const [first, second] = media.videoTracks;
  if (first.codec !== "HEVC/H.265" || second.codec !== "HEVC/H.265"
    || first.width !== second.width || first.height !== second.height) return undefined;
  const hasAac = media.audioTracks.some((track) => track.codec === "AAC-LC" && track.channels === 2 && track.sampleRate === 48000);
  if (!hasAac) return undefined;
  if (first.width === 4096 && first.height === 1344) return { device: "MAX", width: 4096, height: 1344 } as const;
  if (first.width === 5952 && first.height === 1920) return { device: "MAX2", width: 5952, height: 1920 } as const;
  return undefined;
}

export async function inspectGoProMaxVideo(file: File, signal: AbortSignal): Promise<GoProMaxVideoInspection | undefined> {
  if (file.size < 24) return undefined;
  const head = await readBlob(file.slice(0, Math.min(file.size, HEADER_BYTES)), signal);
  if (ascii(head, 4) !== "ftyp") return undefined;
  const moovBox = await locateIsoBmffMoov(file, head, signal);
  if (!moovBox) return undefined;
  const moov = moovBox.end <= head.length
    ? head.subarray(moovBox.start, moovBox.end)
    : moovBox.size <= MAX_FULL_MOOV_BYTES
      ? await readBlob(file.slice(moovBox.start, moovBox.end), signal)
      : await readSparseIsoBmffMoov(file, moovBox, signal);
  if (!moov || !new TextDecoder("latin1").decode(moov).includes("GoPro H.265")) return undefined;
  const media = inspectIsoBmff({ head, tail: moov, tailOffset: moovBox.start });
  const layout = media && supportedLayout(media);
  return media && layout ? { kind: "video", media, ...layout } : undefined;
}

export const GOPRO_MAX_VIDEO_PROBE_BUDGET = HEADER_BYTES + MAX_FULL_MOOV_BYTES;

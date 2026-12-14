import {
  inspectIsoBmff,
  locateIsoBmffMoov,
  readSparseIsoBmffMoov,
  SPARSE_MOOV_BOX_HEADER_BYTES,
  SPARSE_MOOV_MAX_BYTES,
  SPARSE_MOOV_MAX_TOP_LEVEL_BOXES,
  type VideoFileInspection,
} from "@anyfile/browser-video-viewer/container-inspection";

import { parseInsvName, type InsvRole } from "./pairing";
import { insta360DeviceName, inspectInsvMetadata, INSV_METADATA_PROBE_BUDGET, type InsvEmbeddedPreview } from "./insv-metadata";
import { projectionFromInsvCalibration, type PanoramaProjectionProfile } from "./projection";
import { readBlob } from "@anyfile/viewer-protocol";

const HEADER_BYTES = 64 * 1024;
const MAX_FULL_MOOV_BYTES = 256 * 1024;
const DEVICE_TAIL_BYTES = 64 * 1024;
const MIN_LENS_PIXELS = 256;
const MAX_LENS_PIXELS = 4096;
/** Devices whose fixed lens resolutions identify them without reading the Insta360 trailer. */
const KNOWN_SBS_DEVICES: Readonly<Record<number, string>> = { 384: "One RS", 512: "X3", 832: "X4" };
const KNOWN_PAIRED_DEVICES: Readonly<Record<number, string>> = { 2880: "X3", 3072: "One RS" };
const GENERIC_DEVICE = "Insta360";

export interface Insta360VideoInspection {
  readonly kind: "video";
  /** Short model name such as `X3` or `ONE X2`; `Insta360` when the model is not recorded. */
  readonly device: string;
  readonly width: number;
  readonly height: number;
  readonly layout: "sbs" | "paired-files" | "dual-track";
  readonly role?: InsvRole;
  readonly media: VideoFileInspection;
  readonly moovOffset: number;
  readonly projection?: PanoramaProjectionProfile;
  readonly preview?: InsvEmbeddedPreview;
}

function ascii(bytes: Uint8Array, offset: number) {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

type VideoLayout = Insta360VideoInspection["layout"];

/** Classifies the dual-fisheye layout from track geometry; codec, audio and container variants are left to playback. */
function classifyLayout(media: VideoFileInspection, extension: string, paired: boolean) {
  if (media.container !== "MP4" && media.container !== "QuickTime") return undefined;
  const [first] = media.videoTracks;
  if (!first?.width || !first.height) return undefined;
  const { codec, width, height } = first;
  if (codec !== "AVC/H.264" && codec !== "HEVC/H.265") return undefined;
  if (media.videoTracks.some((video) => video.codec !== codec || video.width !== width || video.height !== height)) return undefined;
  let layout: VideoLayout | undefined;
  if (media.videoTracks.length === 1 && width === height * 2) layout = "sbs";
  else if (extension === ".insv" && width === height && media.videoTracks.length === 1 && paired) layout = "paired-files";
  else if (extension === ".insv" && width === height && media.videoTracks.length === 2) layout = "dual-track";
  return layout && height >= MIN_LENS_PIXELS && height <= MAX_LENS_PIXELS ? { layout, width, height } : undefined;
}

async function inspectTailDevice(file: File, signal: AbortSignal) {
  const start = Math.max(0, file.size - DEVICE_TAIL_BYTES);
  const tail = await readBlob(file.slice(start, file.size), signal);
  const match = /Insta360 (ONE [A-Z0-9]+|[A-Z][A-Za-z]*\d+[A-Za-z]*)/.exec(new TextDecoder("latin1").decode(tail));
  return insta360DeviceName(match?.[0]);
}

export async function inspectInsta360Video(file: File, signal: AbortSignal): Promise<Insta360VideoInspection | undefined> {
  if (file.size < 24) return undefined;
  const head = await readBlob(file.slice(0, Math.min(file.size, HEADER_BYTES)), signal);
  if (ascii(head, 4) !== "ftyp") return undefined;
  const moovBox = await locateIsoBmffMoov(file, head, signal);
  if (!moovBox) return undefined;

  let moovBytes: Uint8Array | undefined;
  if (moovBox.end <= head.length) {
    moovBytes = head.subarray(moovBox.start, moovBox.end);
  } else if (moovBox.size <= MAX_FULL_MOOV_BYTES) {
    moovBytes = await readBlob(file.slice(moovBox.start, moovBox.end), signal);
  } else {
    moovBytes = await readSparseIsoBmffMoov(file, moovBox, signal);
  }
  if (!moovBytes) return undefined;

  const media = inspectIsoBmff({ head, tail: moovBytes, tailOffset: moovBox.start });
  if (!media) return undefined;
  const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  const name = parseInsvName(file.name);
  const classified = classifyLayout(media, extension, name !== undefined);
  if (!classified) return undefined;
  const { layout, width, height } = classified;
  const knownDevice = layout === "sbs" ? KNOWN_SBS_DEVICES[height]
    : layout === "paired-files" ? KNOWN_PAIRED_DEVICES[height] : undefined;
  const metadata = knownDevice ? undefined : await inspectInsvMetadata(file, signal);
  const device = knownDevice ?? metadata?.device ?? await inspectTailDevice(file, signal) ?? GENERIC_DEVICE;
  const projection = projectionFromInsvCalibration(metadata?.offsetV3, metadata?.cropWidth, metadata?.cropHeight);
  return {
    kind: "video", device, width, height, layout, media, moovOffset: moovBox.start,
    ...(layout === "paired-files" ? { role: name?.role } : {}),
    ...(layout === "dual-track" ? { projection, preview: metadata?.preview } : {}),
  };
}

export const INSTA360_VIDEO_PROBE_BUDGET = HEADER_BYTES
  + SPARSE_MOOV_MAX_TOP_LEVEL_BOXES * SPARSE_MOOV_BOX_HEADER_BYTES
  + SPARSE_MOOV_MAX_BYTES
  + INSV_METADATA_PROBE_BUDGET
  + DEVICE_TAIL_BYTES;

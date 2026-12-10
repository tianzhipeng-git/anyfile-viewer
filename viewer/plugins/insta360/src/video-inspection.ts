import {
  inspectIsoBmff,
  type VideoFileInspection,
} from "@anyfile/browser-video-viewer/container-inspection";

import { parseInsvName, type InsvRole } from "./pairing";
import { insta360DeviceName, inspectInsvMetadata, INSV_METADATA_PROBE_BUDGET, type InsvEmbeddedPreview } from "./insv-metadata";
import { projectionFromInsvCalibration, type PanoramaProjectionProfile } from "./projection";
import { readBlob } from "@anyfile/viewer-protocol";

const HEADER_BYTES = 64 * 1024;
const BOX_HEADER_BYTES = 16;
const MAX_MOOV_BYTES = 16 * 1024 * 1024;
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

function u32(bytes: Uint8Array, offset: number) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset);
}

function boxSize(bytes: Uint8Array, offset: number) {
  if (offset + 8 > bytes.length) return undefined;
  const size32 = u32(bytes, offset);
  if (size32 === 0) return undefined;
  if (size32 !== 1) return size32 >= 8 ? size32 : undefined;
  if (offset + 16 > bytes.length) return undefined;
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(offset + 8);
  return size >= BigInt(16) && size <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(size) : undefined;
}

function locateMoovAfterMdat(head: Uint8Array, fileSize: number) {
  let offset = 0;
  while (offset + 8 <= head.length) {
    const type = ascii(head, offset + 4);
    const size = boxSize(head, offset);
    if (!size || offset + size > fileSize) return undefined;
    if (type === "moov") return offset;
    if (type === "mdat") return offset + size;
    if (offset + size > head.length) return undefined;
    offset += size;
  }
  return undefined;
}

type VideoLayout = Insta360VideoInspection["layout"];

/** Classifies the dual-fisheye layout from track geometry; codec, audio and container variants are left to playback. */
function classifyLayout(media: VideoFileInspection, extension: string, paired: boolean) {
  if (media.container !== "MP4") return undefined;
  const [first] = media.videoTracks;
  if (!first?.width || !first.height || media.audioTracks.length > 1) return undefined;
  const { codec, width, height } = first;
  if (codec !== "AVC/H.264" && codec !== "HEVC/H.265") return undefined;
  if (media.videoTracks.some((video) => video.codec !== codec || video.width !== width || video.height !== height)) return undefined;
  let layout: VideoLayout | undefined;
  if (media.videoTracks.length === 1 && width === height * 2) layout = "sbs";
  else if (extension === ".insv" && width === height && media.videoTracks.length === 1 && paired) layout = "paired-files";
  else if (extension === ".insv" && width === height && media.videoTracks.length === 2
    && media.audioTracks[0]?.codec.startsWith("AAC")) layout = "dual-track";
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
  const moovOffset = locateMoovAfterMdat(head, file.size);
  if (moovOffset === undefined || moovOffset + 8 > file.size) return undefined;

  const moovHeader = await readBlob(file.slice(moovOffset, Math.min(file.size, moovOffset + BOX_HEADER_BYTES)), signal);
  if (moovHeader.length < 8 || ascii(moovHeader, 4) !== "moov") return undefined;
  const moovSize = boxSize(moovHeader, 0);
  if (!moovSize || moovSize > MAX_MOOV_BYTES || moovOffset + moovSize > file.size) return undefined;
  const moov = await readBlob(file.slice(moovOffset, moovOffset + moovSize), signal);
  const media = inspectIsoBmff({ head, tail: moov, tailOffset: moovOffset });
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
    kind: "video", device, width, height, layout, media, moovOffset,
    ...(layout === "paired-files" ? { role: name?.role } : {}),
    ...(layout === "dual-track" ? { projection, preview: metadata?.preview } : {}),
  };
}

export const INSTA360_VIDEO_PROBE_BUDGET = HEADER_BYTES + BOX_HEADER_BYTES + MAX_MOOV_BYTES
  + INSV_METADATA_PROBE_BUDGET + DEVICE_TAIL_BYTES;

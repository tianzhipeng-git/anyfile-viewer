import {
  inspectIsoBmff,
  locateIsoBmffMoov,
  readSparseIsoBmffMoov,
  SPARSE_MOOV_BOX_HEADER_BYTES,
  SPARSE_MOOV_MAX_TOP_LEVEL_BOXES,
  type IsoBmffBoxSpan,
  type VideoFileInspection,
} from "@anyfile/browser-video-viewer/container-inspection";
import { readBlob } from "@anyfile/viewer-protocol";

const HEADER_BYTES = 64 * 1024;
const MAX_FULL_MOOV_BYTES = 2 * 1024 * 1024;
const MAX_CHILD_BOXES = 64;
const MAX_METADATA_BOX_BYTES = 64 * 1024;
const MAX_METADATA_SCAN_BYTES = 256 * 1024;
const MIN_LENS_PIXELS = 256;
const MAX_LENS_PIXELS = 4096;

const latin1Decoder = new TextDecoder("latin1");

export type DjiOsmoVideoCodec = "hevc" | "avc";

/** Byte range of the DJI `covr` cover thumbnail (JPEG) referenced from a leading `free` box. */
export interface DjiOsmoCoverSpan {
  readonly offset: number;
  readonly size: number;
}

export interface DjiOsmoVideoInspection {
  readonly kind: "video";
  readonly device: "Osmo 360";
  readonly width: number;
  readonly height: number;
  readonly videoCodec: DjiOsmoVideoCodec;
  readonly media: VideoFileInspection;
  readonly cover?: DjiOsmoCoverSpan;
}

function ascii(bytes: Uint8Array, offset: number, length = 4) {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function hasDjiMarker(text: string) {
  return text.includes("djmd")
    || text.includes("dbgi")
    || text.includes("OQ001")
    || /osmo\s*360/i.test(text)
    || /dvtm_[a-z0-9_]+\.proto/i.test(text);
}

/** Reads one ISO BMFF box header at `offset` within `containerEnd`. */
async function readBoxHeaderAt(
  file: File,
  offset: number,
  containerEnd: number,
  signal: AbortSignal,
): Promise<{ readonly type: string; readonly start: number; readonly end: number; readonly size: number } | undefined> {
  const available = containerEnd - offset;
  if (available < 8) return undefined;
  const header = await readBlob(file.slice(offset, offset + Math.min(SPARSE_MOOV_BOX_HEADER_BYTES, available)), signal);
  if (header.length < 8) return undefined;
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const size32 = view.getUint32(0);
  const type = ascii(header, 4);
  let headerBytes = 8;
  let size: number;
  if (size32 === 0) {
    size = containerEnd - offset;
  } else if (size32 === 1) {
    if (header.length < 16) return undefined;
    const size64 = view.getBigUint64(8);
    if (size64 < BigInt(16) || size64 > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
    headerBytes = 16;
    size = Number(size64);
  } else {
    size = size32;
  }
  if (size < headerBytes || !Number.isSafeInteger(offset + size) || offset + size > containerEnd) return undefined;
  return { type, start: offset, end: offset + size, size };
}

/** Checks top-level boxes within `[startOffset, endOffset)` for a DJI `camd` box. */
async function hasTopLevelCamd(file: File, startOffset: number, endOffset: number, signal: AbortSignal): Promise<boolean> {
  let offset = startOffset;
  for (let count = 0; count < SPARSE_MOOV_MAX_TOP_LEVEL_BOXES && offset + 8 <= endOffset; count += 1) {
    const box = await readBoxHeaderAt(file, offset, file.size, signal);
    if (!box) return false;
    if (box.type === "camd") return true;
    offset = box.end;
  }
  return false;
}

/** Checks direct `free`/`udta`/`meta` children of a large `moov` box for DJI markers. */
async function hasMoovMetadataMarker(file: File, moov: IsoBmffBoxSpan, signal: AbortSignal): Promise<boolean> {
  let offset = moov.payloadStart;
  let remainingBytes = MAX_METADATA_SCAN_BYTES;
  for (let count = 0; count < MAX_CHILD_BOXES && offset + 8 <= moov.end; count += 1) {
    const child = await readBoxHeaderAt(file, offset, moov.end, signal);
    if (!child) return false;
    offset = child.end;
    if ((child.type === "free" || child.type === "udta" || child.type === "meta")
      && child.size <= MAX_METADATA_BOX_BYTES
      && child.size <= remainingBytes) {
      remainingBytes -= child.size;
      const bytes = await readBlob(file.slice(child.start, child.end), signal);
      if (hasDjiMarker(latin1Decoder.decode(bytes))) return true;
    }
  }
  return false;
}

function supportedLayout(media: VideoFileInspection): { width: number; height: number; videoCodec: DjiOsmoVideoCodec } | undefined {
  if (media.container !== "MP4" && media.container !== "QuickTime") return undefined;
  const groups = new Map<string, { codec: DjiOsmoVideoCodec; width: number; height: number; count: number }>();
  for (const track of media.videoTracks) {
    const codec: DjiOsmoVideoCodec | undefined = track.codec === "HEVC/H.265"
      ? "hevc"
      : track.codec === "AVC/H.264"
        ? "avc"
        : undefined;
    if (!codec || !track.width || !track.height) continue;
    if (track.width !== track.height || track.width < MIN_LENS_PIXELS || track.width > MAX_LENS_PIXELS) continue;
    const key = `${codec}:${track.width}`;
    const existing = groups.get(key);
    if (existing) existing.count += 1;
    else groups.set(key, { codec, width: track.width, height: track.height, count: 1 });
  }
  const pairs = [...groups.values()].filter((group) => group.count === 2);
  if (pairs.length === 0) return undefined;
  pairs.sort((left, right) => {
    if (left.codec !== right.codec) return left.codec === "hevc" ? -1 : 1;
    return right.width - left.width;
  });
  const best = pairs[0];
  return { width: best.width, height: best.height, videoCodec: best.codec };
}

/**
 * Real Osmo 360 recordings start with a `free` box whose payload is a table of 16-byte
 * `(name, 0, uint32 offset, uint32 size)` spans: `covr` (cover JPEG), `snal` and `camd`.
 * Returns the `covr` span when it points at a complete JPEG inside the file.
 */
function findCoverSpan(head: Uint8Array, fileSize: number): DjiOsmoCoverSpan | undefined {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  let offset = 0;
  while (offset + 8 <= head.length) {
    const size32 = view.getUint32(offset);
    const type = ascii(head, offset + 4);
    const headerBytes = size32 === 1 ? 16 : 8;
    if (offset + headerBytes > head.length) break;
    const size = size32 === 0 ? fileSize - offset : size32 === 1 ? Number(view.getBigUint64(offset + 8)) : size32;
    if (size < headerBytes || offset + size > fileSize) break;
    if (type === "free" && offset + size <= head.length) {
      const payloadStart = offset + headerBytes;
      for (let entry = payloadStart; entry + 16 <= offset + size; entry += 16) {
        if (ascii(head, entry) !== "covr") continue;
        const coverOffset = view.getUint32(entry + 8);
        const coverSize = view.getUint32(entry + 12);
        if (coverSize < 2 || !Number.isSafeInteger(coverOffset + coverSize) || coverOffset + coverSize > fileSize) break;
        return { offset: coverOffset, size: coverSize };
      }
    }
    offset += size;
  }
  return undefined;
}

export async function inspectDjiOsmoVideo(file: File, signal: AbortSignal): Promise<DjiOsmoVideoInspection | undefined> {
  if (file.size < 24) return undefined;
  const head = await readBlob(file.slice(0, Math.min(file.size, HEADER_BYTES)), signal);
  if (ascii(head, 4) !== "ftyp") return undefined;
  const moov = await locateIsoBmffMoov(file, head, signal);
  if (!moov) return undefined;

  let moovBytes: Uint8Array | undefined;
  const isSparse = moov.end > head.length && moov.size > MAX_FULL_MOOV_BYTES;
  if (moov.end <= head.length) {
    moovBytes = head.subarray(moov.start, moov.end);
  } else if (!isSparse) {
    moovBytes = await readBlob(file.slice(moov.start, moov.end), signal);
  } else {
    moovBytes = await readSparseIsoBmffMoov(file, moov, signal);
  }
  if (!moovBytes) return undefined;

  let hasMarker = hasDjiMarker(latin1Decoder.decode(head)) || hasDjiMarker(latin1Decoder.decode(moovBytes));
  if (!hasMarker && isSparse) {
    hasMarker = await hasMoovMetadataMarker(file, moov, signal);
  }
  if (!hasMarker) {
    hasMarker = await hasTopLevelCamd(file, moov.end, file.size, signal)
      || await hasTopLevelCamd(file, 0, moov.start, signal);
  }
  if (!hasMarker) return undefined;

  const media = inspectIsoBmff({ head, tail: moovBytes, tailOffset: moov.start });
  const layout = media && supportedLayout(media);
  if (!media || !layout) return undefined;
  const cover = findCoverSpan(head, file.size);
  return { kind: "video", device: "Osmo 360", ...layout, media, ...(cover ? { cover } : {}) };
}

export const DJI_OSMO_VIDEO_PROBE_BUDGET = HEADER_BYTES + SPARSE_MOOV_MAX_TOP_LEVEL_BOXES * SPARSE_MOOV_BOX_HEADER_BYTES + MAX_FULL_MOOV_BYTES;

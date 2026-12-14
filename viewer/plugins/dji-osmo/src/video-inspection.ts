import { inspectIsoBmff, type VideoFileInspection } from "@anyfile/browser-video-viewer/container-inspection";
import { readBlob } from "@anyfile/viewer-protocol";

const HEADER_BYTES = 64 * 1024;
const BOX_HEADER_BYTES = 16;
const MAX_FULL_MOOV_BYTES = 2 * 1024 * 1024;
const MAX_SPARSE_MOOV_BYTES = 512 * 1024;
const MAX_SPARSE_READS = 256;
const MAX_TOP_LEVEL_BOXES = 64;
const MAX_CHILD_BOXES = 64;
const MAX_TRACKS = 32;
const MAX_HDLR_BYTES = 4 * 1024;
const MAX_STSD_BYTES = 16 * 1024;
const MAX_METADATA_BOX_BYTES = 64 * 1024;
const MIN_LENS_PIXELS = 256;
const MAX_LENS_PIXELS = 4096;

const textEncoder = new TextEncoder();
const latin1Decoder = new TextDecoder("latin1");

export type DjiOsmoVideoCodec = "hevc" | "avc";

export interface DjiOsmoVideoInspection {
  readonly kind: "video";
  readonly device: "Osmo 360";
  readonly width: number;
  readonly height: number;
  readonly videoCodec: DjiOsmoVideoCodec;
  readonly media: VideoFileInspection;
}

interface BoxSpan {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly payloadStart: number;
  readonly size: number;
}

interface ReadBudget {
  remainingBytes: number;
  remainingReads: number;
}

function ascii(bytes: Uint8Array, offset: number, length = 4) {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function parseBoxHeader(bytes: Uint8Array, offset: number, absoluteStart: number, containerEnd: number): BoxSpan | undefined {
  if (offset + 8 > bytes.length) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size32 = view.getUint32(offset);
  const type = ascii(bytes, offset + 4);
  let headerBytes = 8;
  let size: number;
  if (size32 === 0) {
    size = containerEnd - absoluteStart;
  } else if (size32 === 1) {
    if (offset + 16 > bytes.length) return undefined;
    const size64 = view.getBigUint64(offset + 8);
    if (size64 < BigInt(16) || size64 > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
    headerBytes = 16;
    size = Number(size64);
  } else {
    size = size32;
  }
  if (size < headerBytes || !Number.isSafeInteger(absoluteStart + size) || absoluteStart + size > containerEnd) {
    return undefined;
  }
  return { type, start: absoluteStart, end: absoluteStart + size, payloadStart: absoluteStart + headerBytes, size };
}

function hasDjiMarker(text: string) {
  return text.includes("djmd")
    || text.includes("dbgi")
    || text.includes("OQ001")
    || /osmo\s*360/i.test(text)
    || /dvtm_[a-z0-9_]+\.proto/i.test(text);
}

function concatBytes(chunks: readonly Uint8Array[]) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function wrapBox(type: string, payload: Uint8Array) {
  const result = new Uint8Array(8 + payload.length);
  new DataView(result.buffer).setUint32(0, result.length);
  result.set(textEncoder.encode(type), 4);
  result.set(payload, 8);
  return result;
}

async function readBounded(
  file: File,
  start: number,
  length: number,
  budget: ReadBudget,
  signal: AbortSignal,
): Promise<Uint8Array | undefined> {
  if (length <= 0 || start < 0 || start + length > file.size) return undefined;
  if (budget.remainingReads <= 0 || length > budget.remainingBytes) return undefined;
  budget.remainingReads -= 1;
  budget.remainingBytes -= length;
  return readBlob(file.slice(start, start + length), signal);
}

async function readBoxHeaderAt(
  file: File,
  offset: number,
  containerEnd: number,
  budget: ReadBudget,
  signal: AbortSignal,
): Promise<BoxSpan | undefined> {
  const available = containerEnd - offset;
  if (available < 8) return undefined;
  const header = await readBounded(file, offset, Math.min(BOX_HEADER_BYTES, available), budget, signal);
  return header ? parseBoxHeader(header, 0, offset, containerEnd) : undefined;
}

async function findChildBox(
  file: File,
  parentStart: number,
  parentEnd: number,
  targetType: string,
  budget: ReadBudget,
  signal: AbortSignal,
): Promise<BoxSpan | undefined> {
  let offset = parentStart;
  for (let count = 0; count < MAX_CHILD_BOXES && offset + 8 <= parentEnd; count += 1) {
    const child = await readBoxHeaderAt(file, offset, parentEnd, budget, signal);
    if (!child) return undefined;
    if (child.type === targetType) return child;
    offset = child.end;
  }
  return undefined;
}

async function scanTopLevelBoxes(file: File, head: Uint8Array, signal: AbortSignal) {
  const budget: ReadBudget = {
    remainingBytes: MAX_TOP_LEVEL_BOXES * BOX_HEADER_BYTES,
    remainingReads: MAX_TOP_LEVEL_BOXES,
  };
  let offset = 0;
  let moov: BoxSpan | undefined;
  let hasCamd = false;
  for (let count = 0; count < MAX_TOP_LEVEL_BOXES && offset + 8 <= file.size; count += 1) {
    let box: BoxSpan | undefined;
    if (offset + BOX_HEADER_BYTES <= head.length || (offset + 8 <= head.length && offset + 8 === file.size)) {
      box = parseBoxHeader(head, offset, offset, file.size);
    } else {
      box = await readBoxHeaderAt(file, offset, file.size, budget, signal);
    }
    if (!box) break;
    if (offset === 0 && box.type !== "ftyp") return undefined;
    if (box.type === "moov" && !moov) moov = box;
    if (box.type === "camd") hasCamd = true;
    offset = box.end;
  }
  return moov ? { moov, hasCamd } : undefined;
}

async function readSparseMoov(
  file: File,
  moov: BoxSpan,
  hasMarkerAlready: boolean,
  signal: AbortSignal,
): Promise<{ moovBytes: Uint8Array; hasMarker: boolean } | undefined> {
  const budget: ReadBudget = { remainingBytes: MAX_SPARSE_MOOV_BYTES, remainingReads: MAX_SPARSE_READS };
  const syntheticTraks: Uint8Array[] = [];
  let hasMarker = hasMarkerAlready;
  let offset = moov.payloadStart;
  for (let count = 0; count < MAX_CHILD_BOXES && offset + 8 <= moov.end; count += 1) {
    const child = await readBoxHeaderAt(file, offset, moov.end, budget, signal);
    if (!child) break;
    offset = child.end;
    if (child.type === "trak") {
      if (syntheticTraks.length >= MAX_TRACKS) continue;
      const mdia = await findChildBox(file, child.payloadStart, child.end, "mdia", budget, signal);
      if (!mdia) continue;
      let hdlr: BoxSpan | undefined;
      let minf: BoxSpan | undefined;
      let mdiaOffset = mdia.payloadStart;
      for (let i = 0; i < MAX_CHILD_BOXES && mdiaOffset + 8 <= mdia.end; i += 1) {
        const mdiaChild = await readBoxHeaderAt(file, mdiaOffset, mdia.end, budget, signal);
        if (!mdiaChild) break;
        if (mdiaChild.type === "hdlr" && !hdlr) hdlr = mdiaChild;
        if (mdiaChild.type === "minf" && !minf) minf = mdiaChild;
        if (hdlr && minf) break;
        mdiaOffset = mdiaChild.end;
      }
      if (!hdlr || hdlr.size > MAX_HDLR_BYTES) continue;
      const hdlrBytes = await readBounded(file, hdlr.start, hdlr.size, budget, signal);
      if (!hdlrBytes) continue;
      if (!hasMarker && hasDjiMarker(latin1Decoder.decode(hdlrBytes))) hasMarker = true;
      const stbl = minf ? await findChildBox(file, minf.payloadStart, minf.end, "stbl", budget, signal) : undefined;
      const stsd = stbl ? await findChildBox(file, stbl.payloadStart, stbl.end, "stsd", budget, signal) : undefined;
      const stsdBytes = stsd && stsd.size <= MAX_STSD_BYTES
        ? await readBounded(file, stsd.start, stsd.size, budget, signal)
        : undefined;
      if (stsdBytes && !hasMarker && hasDjiMarker(latin1Decoder.decode(stsdBytes))) hasMarker = true;
      const mdiaPayload = stsdBytes
        ? concatBytes([hdlrBytes, wrapBox("minf", wrapBox("stbl", stsdBytes))])
        : hdlrBytes;
      syntheticTraks.push(wrapBox("trak", wrapBox("mdia", mdiaPayload)));
    } else if (!hasMarker && (child.type === "free" || child.type === "udta" || child.type === "meta") && child.size <= MAX_METADATA_BOX_BYTES) {
      const metaBytes = await readBounded(file, child.start, child.size, budget, signal);
      if (metaBytes && hasDjiMarker(latin1Decoder.decode(metaBytes))) hasMarker = true;
    }
  }
  return syntheticTraks.length > 0 ? { moovBytes: wrapBox("moov", concatBytes(syntheticTraks)), hasMarker } : undefined;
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

export async function inspectDjiOsmoVideo(file: File, signal: AbortSignal): Promise<DjiOsmoVideoInspection | undefined> {
  if (file.size < 24) return undefined;
  const head = await readBlob(file.slice(0, Math.min(file.size, HEADER_BYTES)), signal);
  if (ascii(head, 4) !== "ftyp") return undefined;
  const topLevel = await scanTopLevelBoxes(file, head, signal);
  if (!topLevel) return undefined;
  let hasMarker = topLevel.hasCamd || hasDjiMarker(latin1Decoder.decode(head));
  let moovBytes: Uint8Array;
  if (topLevel.moov.end <= head.length) {
    moovBytes = head.subarray(topLevel.moov.start, topLevel.moov.end);
    if (!hasMarker && hasDjiMarker(latin1Decoder.decode(moovBytes))) hasMarker = true;
  } else if (topLevel.moov.size <= MAX_FULL_MOOV_BYTES) {
    moovBytes = await readBlob(file.slice(topLevel.moov.start, topLevel.moov.end), signal);
    if (!hasMarker && hasDjiMarker(latin1Decoder.decode(moovBytes))) hasMarker = true;
  } else {
    const sparse = await readSparseMoov(file, topLevel.moov, hasMarker, signal);
    if (!sparse) return undefined;
    moovBytes = sparse.moovBytes;
    hasMarker = sparse.hasMarker;
  }
  if (!hasMarker) return undefined;
  const media = inspectIsoBmff({ head, tail: moovBytes, tailOffset: topLevel.moov.start });
  const layout = media && supportedLayout(media);
  return media && layout
    ? { kind: "video", device: "Osmo 360", ...layout, media }
    : undefined;
}

export const DJI_OSMO_VIDEO_PROBE_BUDGET = HEADER_BYTES + MAX_TOP_LEVEL_BOXES * BOX_HEADER_BYTES + MAX_FULL_MOOV_BYTES;

import { ViewerError } from "@anyfile/viewer-protocol";

export const MAX_COMPRESSED_FRAME_BYTES = 64 * 1024 * 1024;
export const MAX_ENCAPSULATED_FRAGMENTS = 65_536;
const MAX_BOT_BYTES = 4 * 1024 * 1024;

const ITEM_GROUP = 0xfffe;
const ITEM_TAG = 0xe000;
const SEQ_DELIM_TAG = 0xe0dd;

const invalid = (detail = "Invalid encapsulated DICOM pixel data.") => new ViewerError("invalid-file", detail);
const limit = (detail = "DICOM encapsulated pixel data exceeds resource limit.") => new ViewerError("resource-limit", detail);

export type RangeReader = (offset: number, length: number) => Promise<Uint8Array>;

export interface FragmentSpan {
  readonly offset: number;
  readonly length: number;
}

export type EncapsulatedIndex =
  | { readonly kind: "bot"; readonly firstFragmentOffset: number; readonly offsets: Uint32Array; readonly fileSize: number }
  | { readonly kind: "single"; readonly firstFragmentOffset: number; readonly fileSize: number }
  | { readonly kind: "frames"; readonly frames: readonly (readonly FragmentSpan[])[] };

async function readExact(reader: RangeReader, offset: number, length: number): Promise<Uint8Array> {
  if (length === 0) return new Uint8Array(0);
  const bytes = await reader(offset, length);
  if (bytes.length < length) throw invalid("Truncated DICOM encapsulated pixel data.");
  return bytes;
}

function readItemHeader(bytes: Uint8Array): { group: number; tag: number; length: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    group: view.getUint16(0, true),
    tag: view.getUint16(2, true),
    length: view.getUint32(4, true),
  };
}

async function scanFragments(
  reader: RangeReader,
  startOffset: number,
  endOffset: number,
  maxBytes: number,
): Promise<{ fragments: FragmentSpan[]; totalBytes: number }> {
  const fragments: FragmentSpan[] = [];
  let cursor = startOffset;
  let totalBytes = 0;

  while (cursor + 8 <= endOffset) {
    if (fragments.length >= MAX_ENCAPSULATED_FRAGMENTS) throw limit();
    const header = readItemHeader(await readExact(reader, cursor, 8));
    if (header.group !== ITEM_GROUP) throw invalid();
    if (header.tag === SEQ_DELIM_TAG) break;
    if (header.tag !== ITEM_TAG) throw invalid();
    const dataOffset = cursor + 8;
    if (dataOffset + header.length > endOffset) throw invalid("Encapsulated fragment exceeds file bounds.");
    totalBytes += header.length;
    if (totalBytes > maxBytes) throw limit();
    fragments.push({ offset: dataOffset, length: header.length });
    cursor = dataOffset + header.length;
  }

  return { fragments, totalBytes };
}

/**
 * Indexes DICOM encapsulated pixel data using only small range reads over item headers
 * and the Basic Offset Table, without loading compressed frame payloads into memory.
 */
export async function indexEncapsulatedFrames(
  reader: RangeReader,
  fileSize: number,
  pixelDataOffset: number,
  frameCount: number,
  isJpeg: boolean,
): Promise<EncapsulatedIndex> {
  if (pixelDataOffset + 8 > fileSize) throw invalid();
  const botHeader = readItemHeader(await readExact(reader, pixelDataOffset, 8));
  if (botHeader.group !== ITEM_GROUP || botHeader.tag !== ITEM_TAG) {
    throw invalid("Missing Basic Offset Table item in encapsulated pixel data.");
  }
  const botLength = botHeader.length;
  if (botLength % 4 !== 0) throw invalid("Basic Offset Table length is not a multiple of 4.");
  if (botLength > MAX_BOT_BYTES) throw limit("Basic Offset Table exceeds resource limit.");
  const firstFragmentOffset = pixelDataOffset + 8 + botLength;
  if (firstFragmentOffset > fileSize) throw invalid("Basic Offset Table exceeds file bounds.");

  if (botLength > 0) {
    if (botLength !== frameCount * 4) {
      throw invalid("Basic Offset Table entry count does not match frame count.");
    }
    const botBytes = await readExact(reader, pixelDataOffset + 8, botLength);
    const view = new DataView(botBytes.buffer, botBytes.byteOffset, botBytes.byteLength);
    const offsets = new Uint32Array(frameCount);
    for (let i = 0; i < frameCount; i++) {
      const rel = view.getUint32(i * 4, true);
      if (firstFragmentOffset + rel > fileSize) throw invalid("Basic Offset Table offset exceeds file bounds.");
      if (i > 0 && rel < offsets[i - 1]) throw invalid("Basic Offset Table offsets are not monotonic.");
      offsets[i] = rel;
    }
    return { kind: "bot", firstFragmentOffset, offsets, fileSize };
  }

  if (frameCount === 1) {
    return { kind: "single", firstFragmentOffset, fileSize };
  }

  // Empty BOT with multiple frames: scan only 8-byte item headers (never payloads).
  const { fragments } = await scanFragments(reader, firstFragmentOffset, fileSize, Number.MAX_SAFE_INTEGER);
  if (fragments.length < frameCount) {
    throw invalid("Encapsulated pixel data has fewer fragments than frames.");
  }
  if (fragments.length === frameCount) {
    return { kind: "frames", frames: fragments.map((frag) => [frag]) };
  }
  if (isJpeg) {
    // Group multi-fragment JPEG frames by SOI marker (0xFF 0xD8).
    const grouped: FragmentSpan[][] = [];
    for (const frag of fragments) {
      const head = frag.length >= 2 ? await readExact(reader, frag.offset, 2) : new Uint8Array(0);
      if (head.length === 2 && head[0] === 0xff && head[1] === 0xd8) {
        grouped.push([frag]);
      } else if (grouped.length > 0) {
        grouped[grouped.length - 1].push(frag);
      } else {
        throw invalid("Encapsulated JPEG fragment does not start with SOI marker.");
      }
    }
    if (grouped.length === frameCount) {
      return { kind: "frames", frames: grouped };
    }
  }
  throw invalid("Cannot map multi-fragment encapsulated pixel data without a Basic Offset Table.");
}

export async function readEncapsulatedFrame(
  reader: RangeReader,
  index: EncapsulatedIndex,
  frameIndex: number,
): Promise<Uint8Array> {
  let fragments: readonly FragmentSpan[];
  let totalBytes = 0;

  if (index.kind === "bot") {
    if (frameIndex < 0 || frameIndex >= index.offsets.length) throw invalid();
    const start = index.firstFragmentOffset + index.offsets[frameIndex];
    const end = frameIndex + 1 < index.offsets.length
      ? index.firstFragmentOffset + index.offsets[frameIndex + 1]
      : index.fileSize;
    const scanned = await scanFragments(reader, start, end, MAX_COMPRESSED_FRAME_BYTES);
    fragments = scanned.fragments;
    totalBytes = scanned.totalBytes;
  } else if (index.kind === "single") {
    if (frameIndex !== 0) throw invalid();
    const scanned = await scanFragments(reader, index.firstFragmentOffset, index.fileSize, MAX_COMPRESSED_FRAME_BYTES);
    fragments = scanned.fragments;
    totalBytes = scanned.totalBytes;
  } else {
    if (frameIndex < 0 || frameIndex >= index.frames.length) throw invalid();
    fragments = index.frames[frameIndex];
    for (const frag of fragments) {
      totalBytes += frag.length;
      if (totalBytes > MAX_COMPRESSED_FRAME_BYTES) throw limit();
    }
  }

  if (fragments.length === 0 || totalBytes === 0) {
    throw invalid("Encapsulated DICOM frame contains no compressed data.");
  }
  if (fragments.length === 1) {
    return readExact(reader, fragments[0].offset, fragments[0].length);
  }
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const frag of fragments) {
    const chunk = await readExact(reader, frag.offset, frag.length);
    combined.set(chunk, offset);
    offset += chunk.length;
  }
  return combined;
}

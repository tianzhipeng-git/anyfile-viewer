import { readBlob } from "@anyfile/viewer-protocol";

export const SPARSE_MOOV_BOX_HEADER_BYTES = 16;
export const SPARSE_MOOV_MAX_TOP_LEVEL_BOXES = 64;
export const SPARSE_MOOV_MAX_BYTES = 512 * 1024;

const MAX_SPARSE_READS = 256;
const MAX_CHILD_BOXES = 64;
const MAX_TRACKS = 32;
const MAX_HDLR_BYTES = 4 * 1024;
const MAX_STSD_BYTES = 16 * 1024;

const textEncoder = new TextEncoder();

export interface IsoBmffBoxSpan {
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

function ascii(bytes: Uint8Array, offset: number) {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

function parseBoxHeader(
  bytes: Uint8Array,
  offset: number,
  absoluteStart: number,
  containerEnd: number,
): IsoBmffBoxSpan | undefined {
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
): Promise<IsoBmffBoxSpan | undefined> {
  const available = containerEnd - offset;
  if (available < 8) return undefined;
  const header = await readBounded(file, offset, Math.min(SPARSE_MOOV_BOX_HEADER_BYTES, available), budget, signal);
  return header ? parseBoxHeader(header, 0, offset, containerEnd) : undefined;
}

async function findChildBox(
  file: File,
  parentStart: number,
  parentEnd: number,
  targetType: string,
  budget: ReadBudget,
  signal: AbortSignal,
): Promise<IsoBmffBoxSpan | undefined> {
  let offset = parentStart;
  for (let count = 0; count < MAX_CHILD_BOXES && offset + 8 <= parentEnd; count += 1) {
    const child = await readBoxHeaderAt(file, offset, parentEnd, budget, signal);
    if (!child) return undefined;
    if (child.type === targetType) return child;
    offset = child.end;
  }
  return undefined;
}

/** Sequentially scans top-level ISO BMFF boxes using `head` and bounded header reads until `moov` is found. */
export async function locateIsoBmffMoov(
  file: File,
  head: Uint8Array,
  signal: AbortSignal,
): Promise<IsoBmffBoxSpan | undefined> {
  const budget: ReadBudget = {
    remainingBytes: SPARSE_MOOV_MAX_TOP_LEVEL_BOXES * SPARSE_MOOV_BOX_HEADER_BYTES,
    remainingReads: SPARSE_MOOV_MAX_TOP_LEVEL_BOXES,
  };
  let offset = 0;
  for (let count = 0; count < SPARSE_MOOV_MAX_TOP_LEVEL_BOXES && offset + 8 <= file.size; count += 1) {
    let box: IsoBmffBoxSpan | undefined;
    if (offset + SPARSE_MOOV_BOX_HEADER_BYTES <= head.length || (offset + 8 <= head.length && offset + 8 === file.size)) {
      box = parseBoxHeader(head, offset, offset, file.size);
    } else {
      box = await readBoxHeaderAt(file, offset, file.size, budget, signal);
    }
    if (!box) return undefined;
    if (offset === 0 && box.type !== "ftyp") return undefined;
    if (box.type === "moov") return box;
    offset = box.end;
  }
  return undefined;
}

/** Sparsely reads only `trak/mdia/hdlr` and `minf/stbl/stsd` from a large `moov` box, skipping sample tables. */
export async function readSparseIsoBmffMoov(
  file: File,
  moov: IsoBmffBoxSpan,
  signal: AbortSignal,
): Promise<Uint8Array | undefined> {
  const budget: ReadBudget = { remainingBytes: SPARSE_MOOV_MAX_BYTES, remainingReads: MAX_SPARSE_READS };
  const syntheticTraks: Uint8Array[] = [];
  let offset = moov.payloadStart;
  for (let count = 0; count < MAX_CHILD_BOXES && offset + 8 <= moov.end; count += 1) {
    const child = await readBoxHeaderAt(file, offset, moov.end, budget, signal);
    if (!child) break;
    offset = child.end;
    if (child.type !== "trak" || syntheticTraks.length >= MAX_TRACKS) continue;
    const mdia = await findChildBox(file, child.payloadStart, child.end, "mdia", budget, signal);
    if (!mdia) continue;
    let hdlr: IsoBmffBoxSpan | undefined;
    let minf: IsoBmffBoxSpan | undefined;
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
    const stbl = minf ? await findChildBox(file, minf.payloadStart, minf.end, "stbl", budget, signal) : undefined;
    const stsd = stbl ? await findChildBox(file, stbl.payloadStart, stbl.end, "stsd", budget, signal) : undefined;
    const stsdBytes = stsd && stsd.size <= MAX_STSD_BYTES
      ? await readBounded(file, stsd.start, stsd.size, budget, signal)
      : undefined;
    const mdiaPayload = stsdBytes
      ? concatBytes([hdlrBytes, wrapBox("minf", wrapBox("stbl", stsdBytes))])
      : hdlrBytes;
    syntheticTraks.push(wrapBox("trak", wrapBox("mdia", mdiaPayload)));
  }
  return syntheticTraks.length > 0 ? wrapBox("moov", concatBytes(syntheticTraks)) : undefined;
}

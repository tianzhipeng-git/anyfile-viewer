import { ViewerError, abortError } from "@anyfile/viewer-protocol";

import type { FitsCard } from "./cards";
import { booleanValue, parseCard, numberValue, stringValue } from "./cards";
import {
  BLOCK_BYTES,
  CARD_BYTES,
  MAX_FILE_BYTES,
  MAX_HEADER_BYTES,
  MAX_HDUS,
  MAX_IMAGE_PIXELS,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
} from "./limits";
import type {
  FitsDocument,
  FitsHeader,
  FitsHdu,
  FitsHduSummary,
  FitsImageInfo,
  FitsTableColumn,
  FitsTableInfo,
  FitsWcs,
  HduKind,
} from "./model";

export function invalidFits(message: string): ViewerError {
  return new ViewerError("invalid-file", message);
}
export function limitFits(message: string): ViewerError {
  return new ViewerError("resource-limit", message);
}

export async function readRange(blob: Blob, signal: AbortSignal, offset: number, length: number): Promise<Uint8Array> {
  if (signal.aborted) throw abortError();
  if (length <= 0) return new Uint8Array(0);
  const buffer = await blob.slice(offset, offset + length).arrayBuffer();
  return new Uint8Array(buffer);
}

interface HeaderBlock {
  readonly cards: readonly string[];
  readonly headerBytes: number;
}

/** Reads 2880-byte header blocks until an END card, returning the trimmed card texts. */
async function readHeader(file: Blob, signal: AbortSignal, offset: number, fileSize: number): Promise<HeaderBlock> {
  const cards: string[] = [];
  let position = offset;
  let total = 0;
  while (true) {
    if (position >= fileSize) throw invalidFits("FITS header ends without an END card.");
    const block = await readRange(file, signal, position, Math.min(BLOCK_BYTES, fileSize - position));
    if (block.byteLength < BLOCK_BYTES) throw invalidFits("FITS header block is truncated.");
    let decoded = "";
    for (let index = 0; index < block.byteLength; index += 1) decoded += String.fromCharCode(block[index]);
    let ended = false;
    for (let index = 0; index + CARD_BYTES <= BLOCK_BYTES; index += CARD_BYTES) {
      const text = decoded.slice(index, index + CARD_BYTES);
      const keyword = text.slice(0, 8).trim();
      if (keyword === "END") {
        ended = true;
        break;
      }
      cards.push(text);
    }
    total += BLOCK_BYTES;
    position += BLOCK_BYTES;
    if (ended) return { cards, headerBytes: total };
    if (total >= MAX_HEADER_BYTES) throw limitFits(`FITS header exceeds the ${MAX_HEADER_BYTES} byte limit.`);
  }
}

function buildHeader(rawCards: readonly string[]): FitsHeader {
  const cards: FitsCard[] = [];
  const map = new Map<string, FitsCard>();
  for (const raw of rawCards) {
    const card = parseCard(raw);
    if (!card) continue;
    cards.push(card);
    if (card.keyword && !map.has(card.keyword)) map.set(card.keyword, card);
  }
  return { cards, map };
}

function hduKindOf(extension: string | undefined, index: number): HduKind {
  if (index === 0) return "primary";
  switch ((extension ?? "").trim().toUpperCase()) {
    case "IMAGE": return "image";
    case "BINTABLE": return "bintable";
    case "TABLE": return "table";
    default: return "unknown";
  }
}

/** Number of data bytes declared by an HDU header (before the 2880-byte padding). */
function declaredDataBytes(kind: HduKind, header: FitsHeader): number {
  const naxis = numberValue(header.map.get("NAXIS")) ?? 0;
  if (naxis === 0) return 0;
  const axes: number[] = [];
  for (let index = 1; index <= naxis; index += 1) {
    const value = numberValue(header.map.get(`NAXIS${index}`)) ?? 0;
    if (!Number.isSafeInteger(value) || value < 0) throw invalidFits(`Invalid NAXIS${index} value.`);
    axes.push(value);
  }
  const pcount = numberValue(header.map.get("PCOUNT")) ?? 0;
  if (kind === "bintable" || kind === "table") {
    const rowBytes = axes[0] ?? 0;
    const rows = axes[1] ?? 0;
    return rowBytes * rows + (kind === "bintable" ? Math.max(0, pcount) : 0);
  }
  const bitpix = Math.abs(numberValue(header.map.get("BITPIX")) ?? 0);
  if (bitpix === 0) return 0;
  let product = 1;
  for (const axis of axes) product *= axis;
  return Math.trunc((product * bitpix) / 8);
}

function axesOf(header: FitsHeader): number[] {
  const naxis = numberValue(header.map.get("NAXIS")) ?? 0;
  const axes: number[] = [];
  for (let index = 1; index <= naxis; index += 1) axes.push(numberValue(header.map.get(`NAXIS${index}`)) ?? 0);
  return axes;
}

function imageInfoFor(header: FitsHeader, axes: readonly number[], dataBytes: number): FitsImageInfo {
  const bitpix = numberValue(header.map.get("BITPIX")) ?? 0;
  const width = axes[0] ?? 0;
  const height = axes[1] ?? 0;
  const pixelCount = width * height;
  const truncated = pixelCount > MAX_IMAGE_PIXELS;
  const bscale = numberValue(header.map.get("BSCALE")) ?? 1;
  const bzero = numberValue(header.map.get("BZERO")) ?? 0;
  const wcs = wcsFor(header);
  return {
    width,
    height,
    bitpix,
    pixelCount: Math.min(pixelCount, MAX_IMAGE_PIXELS),
    bscale,
    bzero,
    truncated: truncated || dataBytes < pixelCount * Math.abs(bitpix) / 8,
    ...(axes.length > 2 ? { sliceNote: `Showing the first plane of ${axes.slice(1).join(" × ")}` } : {}),
    ...(wcs ? { wcs } : {}),
  };
}

function wcsFor(header: FitsHeader): FitsWcs | undefined {
  const value = (keyword: string) => numberValue(header.map.get(keyword));
  const ctype1 = stringValue(header.map.get("CTYPE1"));
  const ctype2 = stringValue(header.map.get("CTYPE2"));
  const hasWcs = Boolean(ctype1 || ctype2 || value("CRVAL1") !== undefined || value("CRVAL2") !== undefined
    || value("CRPIX1") !== undefined || value("CD1_1") !== undefined);
  if (!hasWcs) return undefined;
  return {
    ctype1, ctype2,
    crpix1: value("CRPIX1"), crpix2: value("CRPIX2"),
    crval1: value("CRVAL1"), crval2: value("CRVAL2"),
    cdelt1: value("CDELT1"), cdelt2: value("CDELT2"),
    cunit1: stringValue(header.map.get("CUNIT1")), cunit2: stringValue(header.map.get("CUNIT2")),
    radesys: stringValue(header.map.get("RADESYS")), equinox: value("EQUINOX"),
    cdMatrix: value("CD1_1") !== undefined || value("CD2_1") !== undefined,
  };
}

function tableInfoFor(header: FitsHeader, axes: readonly number[]): FitsTableInfo {
  const rowBytes = axes[0] ?? 0;
  const rowCount = axes[1] ?? 0;
  const fields = Math.max(0, numberValue(header.map.get("TFIELDS")) ?? 0);
  if (fields > MAX_TABLE_COLUMNS) throw limitFits(`FITS table declares ${fields} columns; the limit is ${MAX_TABLE_COLUMNS}.`);
  if (rowCount > MAX_TABLE_ROWS) throw limitFits(`FITS table declares ${rowCount} rows; the limit is ${MAX_TABLE_ROWS}.`);
  const columns: FitsTableColumn[] = [];
  for (let index = 1; index <= fields; index += 1) {
    const name = stringValue(header.map.get(`TTYPE${index}`)) ?? `column ${index}`;
    const tform = stringValue(header.map.get(`TFORM${index}`)) ?? "";
    columns.push({
      index: index - 1,
      name,
      tform,
      ...(stringValue(header.map.get(`TUNIT${index}`)) ? { tunit: stringValue(header.map.get(`TUNIT${index}`)) } : {}),
    });
  }
  return { rowBytes, rowCount, columns };
}

export function hduLabel(summary: FitsHduSummary): string {
  const name = summary.extname ? `${summary.extname}` : summary.kind;
  switch (summary.kind) {
    case "bintable":
      return `BINTABLE ${summary.extname ? `${summary.extname} · ` : ""}${summary.axes[1] ?? 0} rows × ${summary.axes[0] ?? 0} bytes`;
    case "table":
      return `TABLE ${summary.extname ? `${summary.extname} · ` : ""}${summary.axes[1] ?? 0} rows`;
    default:
      return summary.empty ? `${name} (no data)` : `${name} ${summary.axes.slice(0, 2).reverse().join(" × ")}${summary.bitpix ? ` · bitpix ${summary.bitpix}` : ""}`;
  }
}

/** Parses the HDU skeleton of a FITS file by reading only headers and size fields. */
export async function parseFitsStructure(file: Blob, signal: AbortSignal): Promise<FitsDocument> {
  if (signal.aborted) throw abortError();
  if (file.size === 0) throw invalidFits("FITS file is empty.");
  if (file.size > MAX_FILE_BYTES) throw limitFits(`FITS file exceeds the ${MAX_FILE_BYTES} byte limit.`);
  const first = await readRange(file, signal, 0, Math.min(BLOCK_BYTES, file.size));
  const firstKeyword = new TextDecoder("ascii").decode(first.subarray(0, Math.min(8, first.length))).trim();
  if (firstKeyword !== "SIMPLE") throw invalidFits("Missing FITS SIMPLE header card.");

  const hdus: FitsHdu[] = [];
  const notices: string[] = [];
  let offset = 0;
  while (offset < file.size) {
    if (hdus.length >= MAX_HDUS) { notices.push(`Stopped after ${MAX_HDUS} HDUs.`); break; }
    const block = await readHeader(file, signal, offset, file.size);
    const header = buildHeader(block.cards);
    if (hdus.length === 0 && booleanValue(header.map.get("SIMPLE")) !== true) throw invalidFits("First HDU is not a valid primary HDU.");
    const extension = hdus.length === 0 ? "PRIMARY" : (stringValue(header.map.get("XTENSION")) ?? "").toUpperCase();
    const kind = hduKindOf(extension, hdus.length);
    const axes = axesOf(header);
    const dataBytes = declaredDataBytes(kind, header);
    const dataOffset = offset + block.headerBytes;
    const padded = Math.ceil(dataBytes / BLOCK_BYTES) * BLOCK_BYTES;
    const extname = stringValue(header.map.get("EXTNAME"));
    const extver = numberValue(header.map.get("EXTVER"));
    const summary: FitsHduSummary = {
      index: hdus.length, kind, extension, headerOffset: offset, dataOffset,
      headerBytes: block.headerBytes, dataBytes, cards: block.cards.length,
      bitpix: numberValue(header.map.get("BITPIX")) ?? 0, axes, empty: axes.every((axis) => axis === 0),
      ...(extname ? { extname } : {}), ...(extver !== undefined ? { extver } : {}),
      label: "",
    };
    const labelled = { ...summary, label: hduLabel(summary) };
    const hdu: FitsHdu = { summary: labelled, header };
    if (kind === "primary" || kind === "image") {
      if (dataBytes > 0) hdu.image = imageInfoFor(header, axes, dataBytes);
    } else if (kind === "bintable" || kind === "table") {
      hdu.table = tableInfoFor(header, axes);
    }
    hdus.push(hdu);
    const next = dataOffset + padded;
    if (next <= offset) break;
    offset = next;
  }
  return { fileSize: file.size, hdus, notices };
}

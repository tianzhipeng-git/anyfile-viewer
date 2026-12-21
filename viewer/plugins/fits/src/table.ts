import { abortError } from "@anyfile/viewer-protocol";

import { invalidFits } from "./fits";
import { MAX_CELL_CHARS } from "./limits";
import type { FitsHdu, FitsTableColumn } from "./model";

/** Parsed TFORM: a repeat count (default 1) plus a single-letter type code. */
export interface TableField {
  readonly column: FitsTableColumn;
  readonly repeat: number;
  readonly code: string;
  readonly byteWidth: number;
  readonly offset: number;
}

const TYPE_BYTES: Record<string, number> = {
  L: 1, B: 1, I: 2, J: 4, K: 8, A: 1, E: 4, D: 8, C: 8, M: 16,
};

const FORMAT = /^(\d*)([LBIJKACEDMPQX])(.*)$/;

/** Parse `TFORMn` values into byte offsets and widths; variable-length (P/Q) still reserve 8/16 bytes here. */
export function readTableFields(columns: readonly FitsTableColumn[]): TableField[] {
  let offset = 0;
  const fields: TableField[] = [];
  for (const column of columns) {
    const match = FORMAT.exec(column.tform.trim());
    if (!match) throw invalidFits(`Unsupported table format "${column.tform}".`);
    const repeat = match[1] ? Number(match[1]) : 1;
    const code = match[2];
    let byteWidth: number;
    if (code === "P") byteWidth = 8;
    else if (code === "Q") byteWidth = 16;
    else if (code === "X") byteWidth = Math.ceil(repeat / 8);
    else byteWidth = (TYPE_BYTES[code] ?? 0) * repeat;
    if (byteWidth === 0 || !Number.isFinite(byteWidth)) throw invalidFits(`Unsupported table format "${column.tform}".`);
    fields.push({ column, repeat, code, byteWidth, offset });
    offset += byteWidth;
  }
  return fields;
}

function cellForScalar(view: DataView, byteOffset: number, code: string): string | number | boolean | null {
  switch (code) {
    case "L": return view.getUint8(byteOffset) !== 0;
    case "B": return view.getUint8(byteOffset);
    case "I": return view.getInt16(byteOffset, false);
    case "J": return view.getInt32(byteOffset, false);
    case "K": return Number(view.getBigInt64(byteOffset, false));
    case "E": return view.getFloat32(byteOffset, false);
    case "D": return view.getFloat64(byteOffset, false);
    case "C": return `${view.getFloat32(byteOffset, false)}, ${view.getFloat32(byteOffset + 4, false)}`;
    case "M": return `${view.getFloat64(byteOffset, false)}, ${view.getFloat64(byteOffset + 8, false)}`;
    default: return null;
  }
}

function truncateCell(text: string): string {
  return text.length > MAX_CELL_CHARS ? `${text.slice(0, MAX_CELL_CHARS - 1)}…` : text;
}

function textCell(bytes: Uint8Array, start: number, length: number): string {
  let end = start + length;
  while (end > start && (bytes[end - 1] === 0 || bytes[end - 1] === 0x20)) end -= 1;
  let text = "";
  for (let index = start; index < end; index += 1) {
    const byte = bytes[index];
    text += byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : ".";
  }
  return truncateCell(text.trim());
}

/** Converts one field of one row into a display string. */
function formatCell(bytes: Uint8Array, view: DataView, field: TableField, rowStart: number): string {
  const start = rowStart + field.offset;
  if (field.code === "A") return textCell(bytes, start, field.repeat);
  if (field.code === "X") {
    let bits = "";
    for (let index = 0; index < field.repeat; index += 1) bits += (bytes[start + (index >> 3)] >> (index & 7)) & 1;
    return truncateCell(bits);
  }
  if (field.code === "P" || field.code === "Q") return "<variable-length column>";
  if (field.repeat === 1) {
    const value = cellForScalar(view, start, field.code);
    return value === null ? "<binary>" : String(value);
  }
  const items: string[] = [];
  const element = TYPE_BYTES[field.code] ?? 0;
  for (let index = 0; index < field.repeat; index += 1) {
    if (items.join(", ").length > MAX_CELL_CHARS) { items.push("…"); break; }
    const value = cellForScalar(view, start + index * element, field.code);
    items.push(value === null ? "?" : String(value));
  }
  return truncateCell(items.join(", "));
}

export interface FitsTableRow {
  readonly index: number;
  readonly cells: readonly string[];
}

/** Decodes a window of BINTABLE rows into display cells. */
export async function readTableRows(
  file: Blob,
  signal: AbortSignal,
  hdu: FitsHdu,
  startRow: number,
  rowCount: number,
): Promise<FitsTableRow[]> {
  const table = hdu.table;
  if (!table) throw invalidFits("This HDU has no table data.");
  const fields = readTableFields(table.columns);
  const first = Math.max(0, Math.min(startRow, table.rowCount));
  const count = Math.max(0, Math.min(rowCount, table.rowCount - first));
  if (count === 0) return [];
  const bytesPerRow = table.rowBytes || fields.reduce((sum, field) => sum + field.byteWidth, 0);
  const offset = hdu.summary.dataOffset + first * bytesPerRow;
  const length = count * bytesPerRow;
  if (offset + length > file.size) throw invalidFits("FITS table data is truncated.");
  if (signal.aborted) throw abortError();
  const buffer = await file.slice(offset, offset + length).arrayBuffer();
  if (signal.aborted) throw abortError();
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const rows: FitsTableRow[] = [];
  for (let row = 0; row < count; row += 1) {
    const rowStart = row * bytesPerRow;
    rows.push({
      index: first + row,
      cells: fields.map((field) => formatCell(bytes, view, field, rowStart)),
    });
  }
  return rows;
}

/** Headers of a table for display: column names plus unit, when present. */
export function tableColumnLabels(hdu: FitsHdu): string[] {
  const table = hdu.table;
  if (!table) return [];
  return table.columns.map((column) => (column.tunit ? `${column.name} (${column.tunit})` : column.name));
}

import { read, type CellObject, type WorkBook, type WorkSheet } from "xlsx";

export const MAX_FILE_BYTES = 128 * 1024 * 1024;
export const MAX_PARSED_CELLS = 1_000_000;
export const MAX_WORKSHEETS = 100;
export const MAX_COLUMNS = 200;
export const ZIP_BASED_EXTENSIONS = [".xlsx", ".xlsm", ".xlsb", ".ods", ".numbers"] as const;
export const DELIMITED_TEXT_EXTENSIONS = [".csv", ".tsv"] as const;

type DenseSheet = (CellObject | undefined)[][];

export type SheetTableSchema = {
  readonly name: string;
  readonly rowCount: number;
  readonly dataRowCount: number;
  readonly columnCount: number;
  readonly hasHeaderRow: boolean;
  readonly startRowIndex: number;
  readonly columns: readonly string[];
};

export type SheetMetrics = {
  readonly name: string;
  readonly rowCount: number;
  readonly columnCount: number;
  readonly actualColumnCount: number;
  readonly populatedCells: number;
};

export class ExcelWorkbookError extends Error {
  constructor(
    readonly code: "invalid-file" | "resource-limit",
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ExcelWorkbookError";
  }
}

export function hasZipSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  );
}

export function requiresZipContainer(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return ZIP_BASED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function isDelimitedTextFile(fileName: string | undefined): boolean {
  if (!fileName) return false;
  const lower = fileName.toLowerCase();
  return DELIMITED_TEXT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function decodeDelimitedText(bytes: Uint8Array): string {
  if (bytes.byteLength >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder("utf-16le").decode(bytes);
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder("utf-16be").decode(bytes);
    }
  }
  return new TextDecoder("utf-8").decode(bytes);
}

export function columnLabel(index: number): string {
  let label = "";
  for (let value = index; value > 0; value = Math.floor((value - 1) / 26)) {
    label = String.fromCharCode(65 + ((value - 1) % 26)) + label;
  }
  return label;
}

export function isPopulatedCell(cell: CellObject | undefined): cell is CellObject {
  if (!cell || cell.t === "z") return false;
  if (cell.w !== undefined && cell.w !== "") return true;
  if (cell.v === undefined || cell.v === null || cell.v === "") return false;
  return true;
}

export function formatDenseCell(cell: CellObject | undefined, locale?: string): string {
  if (!isPopulatedCell(cell)) return "";
  if (cell.w !== undefined) return String(cell.w);
  if (cell.v instanceof Date) {
    return locale ? cell.v.toLocaleString(locale) : cell.v.toISOString();
  }
  if (cell.v === null || cell.v === undefined) return "";
  return String(cell.v);
}

export function getDenseData(sheet: WorkSheet | undefined): DenseSheet | undefined {
  return sheet?.["!data"] as DenseSheet | undefined;
}

/**
 * Computes actual populated dimensions and cell count from dense `!data`,
 * ignoring empty formatted stub cells (`t === "z"`) and inflated `!ref` bounds.
 */
export function inspectDenseSheet(sheet: WorkSheet | undefined, name: string): SheetMetrics {
  const data = getDenseData(sheet);
  if (!data || data.length === 0) {
    return { name, rowCount: 0, columnCount: 0, actualColumnCount: 0, populatedCells: 0 };
  }

  let populatedCells = 0;
  let lastRow = -1;
  let maxCol = -1;

  for (let r = 0; r < data.length; r += 1) {
    const row = data[r];
    if (!row || row.length === 0) continue;
    let rowHasValue = false;
    for (let c = 0; c < row.length; c += 1) {
      if (!isPopulatedCell(row[c])) continue;
      populatedCells += 1;
      rowHasValue = true;
      if (c > maxCol) maxCol = c;
    }
    if (rowHasValue) lastRow = r;
  }

  if (lastRow < 0 || maxCol < 0) {
    return { name, rowCount: 0, columnCount: 0, actualColumnCount: 0, populatedCells: 0 };
  }

  const actualColumnCount = maxCol + 1;
  return {
    name,
    rowCount: lastRow + 1,
    columnCount: Math.min(actualColumnCount, MAX_COLUMNS),
    actualColumnCount,
    populatedCells,
  };
}

export function parseDenseWorkbook(
  bytes: Uint8Array,
  resourceMessage: string,
  fileName?: string,
): { workbook: WorkBook; sheets: SheetMetrics[] } {
  const commonOptions = {
    dense: true,
    cellFormula: false,
    cellHTML: false,
    cellStyles: false,
    cellText: true,
  } as const;
  const workbook: WorkBook = isDelimitedTextFile(fileName)
    ? read(decodeDelimitedText(bytes), { type: "string", ...commonOptions })
    : read(bytes, { type: "array", ...commonOptions });
  if (workbook.SheetNames.length > MAX_WORKSHEETS) {
    throw new ExcelWorkbookError("resource-limit", resourceMessage);
  }

  let totalPopulatedCells = 0;
  const sheets: SheetMetrics[] = [];
  for (const name of workbook.SheetNames) {
    const metrics = inspectDenseSheet(workbook.Sheets[name], name);
    totalPopulatedCells += metrics.populatedCells;
    if (totalPopulatedCells > MAX_PARSED_CELLS) {
      throw new ExcelWorkbookError("resource-limit", resourceMessage);
    }
    sheets.push(metrics);
  }

  return { workbook, sheets };
}

export function readDenseRow(
  data: DenseSheet | undefined,
  rowIndex: number,
  columnCount: number,
  locale?: string,
): string[] {
  const row = data?.[rowIndex];
  const cells = new Array<string>(columnCount);
  for (let col = 0; col < columnCount; col += 1) {
    cells[col] = formatDenseCell(row?.[col], locale);
  }
  return cells;
}

export function readDensePage(
  sheet: WorkSheet | undefined,
  metrics: SheetMetrics,
  requestedPage: number,
  pageSize: number,
  locale?: string,
): { rowOffset: number; rows: string[][] } {
  const pageCount = Math.max(1, Math.ceil(metrics.rowCount / pageSize));
  const pageIndex = Math.min(Math.max(0, requestedPage), pageCount - 1);
  const rowOffset = pageIndex * pageSize;
  const endRow = Math.min(rowOffset + pageSize, metrics.rowCount);
  const data = getDenseData(sheet);
  const rows: string[][] = [];
  for (let r = rowOffset; r < endRow; r += 1) {
    rows.push(readDenseRow(data, r, metrics.columnCount, locale));
  }
  return { rowOffset, rows };
}

/**
 * Derives SQL table columns for a worksheet. Treats row 0 as a header row only when
 * the sheet has at least 2 rows and every populated cell in row 0 is a string;
 * otherwise falls back to Excel column letters (A, B, ...).
 */
export function deriveSheetTableSchema(sheet: WorkSheet | undefined, metrics: SheetMetrics): SheetTableSchema {
  if (metrics.rowCount === 0 || metrics.columnCount === 0) {
    return {
      name: metrics.name,
      rowCount: metrics.rowCount,
      dataRowCount: 0,
      columnCount: 0,
      hasHeaderRow: false,
      startRowIndex: 0,
      columns: [],
    };
  }

  const data = getDenseData(sheet);
  const firstRow = data?.[0];
  let hasHeaderRow = false;
  if (metrics.rowCount >= 2 && firstRow) {
    let populatedInFirstRow = 0;
    let allStrings = true;
    for (let c = 0; c < metrics.columnCount; c += 1) {
      const cell = firstRow[c];
      if (!isPopulatedCell(cell)) continue;
      populatedInFirstRow += 1;
      if (cell.t !== "s") {
        allStrings = false;
        break;
      }
    }
    hasHeaderRow = populatedInFirstRow > 0 && allStrings;
  }

  const columns: string[] = [];
  const seen = new Set<string>();
  for (let c = 0; c < metrics.columnCount; c += 1) {
    const fallback = columnLabel(c + 1);
    const raw = hasHeaderRow ? formatDenseCell(firstRow?.[c]).trim().replace(/\s+/g, " ") : "";
    const base = raw || fallback;
    let candidate = base;
    let suffix = 2;
    while (seen.has(candidate.toLowerCase())) {
      candidate = `${base}_${suffix}`;
      suffix += 1;
    }
    seen.add(candidate.toLowerCase());
    columns.push(candidate);
  }

  return {
    name: metrics.name,
    rowCount: metrics.rowCount,
    dataRowCount: hasHeaderRow ? metrics.rowCount - 1 : metrics.rowCount,
    columnCount: metrics.columnCount,
    hasHeaderRow,
    startRowIndex: hasHeaderRow ? 1 : 0,
    columns,
  };
}

export type SqliteCellValue = string | number | null;

export function toSqliteCellValue(cell: CellObject | undefined): SqliteCellValue {
  if (!isPopulatedCell(cell)) return null;
  if (cell.t === "n" && typeof cell.v === "number" && Number.isFinite(cell.v)) {
    return cell.v;
  }
  if (cell.t === "b") {
    return cell.v ? 1 : 0;
  }
  if (cell.t === "d" && cell.v instanceof Date) {
    return cell.v.toISOString();
  }
  return formatDenseCell(cell);
}

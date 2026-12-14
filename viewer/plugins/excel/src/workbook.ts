import { read, type CellObject, type WorkBook, type WorkSheet } from "xlsx";

export const MAX_FILE_BYTES = 128 * 1024 * 1024;
export const MAX_PARSED_CELLS = 1_000_000;
export const MAX_WORKSHEETS = 100;
export const MAX_COLUMNS = 200;
export const ZIP_BASED_EXTENSIONS = [".xlsx", ".xlsm", ".xlsb", ".ods", ".numbers"] as const;

type DenseSheet = (CellObject | undefined)[][];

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
): { workbook: WorkBook; sheets: SheetMetrics[] } {
  const workbook: WorkBook = read(bytes, {
    type: "array",
    dense: true,
    cellFormula: false,
    cellHTML: false,
    cellStyles: false,
    cellText: true,
  });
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

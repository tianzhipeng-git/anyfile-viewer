import { read, utils, type WorkBook, type WorkSheet } from "xlsx";
import {
  AgentError,
  HARD_READ_MAX_BYTES,
  abortError,
  isViewerAbortError,
  parsePositionCursor,
  readBlob,
  renderMarkdownTablePage,
  truncateUtf8,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

const PLUGIN_ID = "excel-workbook";
const MAX_FILE_BYTES = 128 * 1024 * 1024;
const MAX_PARSED_CELLS = 1_000_000;
const MAX_WORKSHEETS = 100;
const MAX_COLUMNS = 200;
const ZIP_BASED_EXTENSIONS = [".xlsx", ".xlsm", ".xlsb", ".ods", ".numbers"];

function hasZipSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  return bytes[0] === 0x50 && bytes[1] === 0x4b && (
    (bytes[2] === 0x03 && bytes[3] === 0x04) ||
    (bytes[2] === 0x05 && bytes[3] === 0x06) ||
    (bytes[2] === 0x07 && bytes[3] === 0x08)
  );
}

function requiresZipContainer(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return ZIP_BASED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function columnLabel(index: number): string {
  let label = "";
  for (let value = index; value > 0; value = Math.floor((value - 1) / 26)) {
    label = String.fromCharCode(65 + ((value - 1) % 26)) + label;
  }
  return label;
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function mapError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "Failed to parse spreadsheet workbook.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

async function loadWorkbook(context: ExtractContext): Promise<WorkBook> {
  if (context.signal.aborted) throw abortError();
  if (context.file.size > MAX_FILE_BYTES) {
    throw new AgentError("resource-limit", "Workbook exceeds the 128 MiB extraction limit.", { pluginId: PLUGIN_ID });
  }
  const bytes = await readBlob(context.file, context.signal);
  if (context.signal.aborted) throw abortError();
  if (requiresZipContainer(context.file.name) && !hasZipSignature(bytes)) {
    throw new AgentError("invalid-file", "File is not a valid ZIP-based spreadsheet workbook.", { pluginId: PLUGIN_ID });
  }
  try {
    const workbook = read(bytes, {
      type: "array",
      dense: true,
      cellFormula: false,
      cellHTML: false,
      cellStyles: false,
      cellText: true,
      sheetRows: MAX_PARSED_CELLS + 1,
    });
    if (workbook.SheetNames.length > MAX_WORKSHEETS) {
      throw new AgentError("resource-limit", `Workbook exceeds the ${MAX_WORKSHEETS} worksheet limit.`, { pluginId: PLUGIN_ID });
    }
    return workbook;
  } catch (error) {
    mapError(error);
  }
}

function sheetDimensions(sheet: WorkSheet | undefined): { rows: number; cols: number } {
  if (!sheet?.["!ref"]) return { rows: 0, cols: 0 };
  const range = utils.decode_range(sheet["!ref"]);
  return {
    rows: Math.max(0, range.e.r + 1),
    cols: Math.min(Math.max(0, range.e.c + 1), MAX_COLUMNS),
  };
}

function resolveSheetName(workbook: WorkBook, target: string | undefined): string | undefined {
  if (target === undefined) return workbook.SheetNames[0];
  if (!target.startsWith("sheet:")) {
    throw new AgentError("target-not-found", `Unknown spreadsheet target: "${target}".`, { pluginId: PLUGIN_ID });
  }
  const rest = target.slice("sheet:".length);
  if (workbook.SheetNames.includes(rest)) return rest;
  try {
    const decoded = decodeURIComponent(rest);
    if (workbook.SheetNames.includes(decoded)) return decoded;
  } catch {
    throw new AgentError("target-not-found", `Malformed spreadsheet target: "${target}".`, { pluginId: PLUGIN_ID });
  }
  if (/^[1-9]\d*$/.test(rest)) {
    const index = Number(rest) - 1;
    if (index >= 0 && index < workbook.SheetNames.length) return workbook.SheetNames[index];
  }
  throw new AgentError("target-not-found", `Worksheet not found: "${target}".`, { pluginId: PLUGIN_ID });
}

const excelExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const workbook = await loadWorkbook(context);
    const targets: TargetEntry[] = workbook.SheetNames.map((name) => {
      const { rows } = sheetDimensions(workbook.Sheets[name]);
      return {
        id: `sheet:${encodeURIComponent(name)}`,
        title: name,
        kind: "sheet",
        size: rows,
      };
    });

    return {
      metadata: {
        sizeBytes: context.source.size,
        sheetCount: workbook.SheetNames.length,
        sheetNames: workbook.SheetNames,
      },
      targets,
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const workbook = await loadWorkbook(context);
    const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
    const sheetName = resolveSheetName(workbook, params.target);
    const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
    const needle = params.filter?.trim().toLowerCase();
    const filterApplied = needle ? true : undefined;

    if (!sheetName) {
      if (start > 0) {
        throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
      }
      const truncated = truncateUtf8("Workbook contains no worksheets.", maxBytes);
      return {
        content: truncated.text,
        contentType: "markdown",
        truncated: truncated.truncated,
        ...(filterApplied !== undefined ? { filterApplied } : {}),
      };
    }

    const sheet = workbook.Sheets[sheetName];
    const dims = sheetDimensions(sheet);
    if (dims.rows === 0 || dims.cols === 0) {
      if (start > 0) {
        throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
      }
      const truncated = truncateUtf8(`Worksheet "${sheetName}" is empty.`, maxBytes);
      return {
        content: truncated.text,
        contentType: "markdown",
        truncated: truncated.truncated,
        ...(filterApplied !== undefined ? { filterApplied } : {}),
      };
    }

    if (dims.rows * dims.cols > MAX_PARSED_CELLS) {
      throw new AgentError("resource-limit", `Worksheet "${sheetName}" exceeds the ${MAX_PARSED_CELLS} cell limit.`, {
        pluginId: PLUGIN_ID,
      });
    }

    const rawRows = utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: true,
      range: { s: { r: 0, c: 0 }, e: { r: dims.rows - 1, c: dims.cols - 1 } },
    });

    if (start > rawRows.length) {
      throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
    }

    const columns = ["Row", ...Array.from({ length: dims.cols }, (_, index) => columnLabel(index + 1))];

    function* rowGenerator(): Generator<readonly string[] | null> {
      for (let index = start; index < rawRows.length; index += 1) {
        const sourceRow = rawRows[index] ?? [];
        const formatted = [
          String(index + 1),
          ...Array.from({ length: dims.cols }, (_, col) => formatCell(sourceRow[col])),
        ];
        if (needle && !formatted.some((cell) => cell.toLowerCase().includes(needle))) {
          yield null;
        } else {
          yield formatted;
        }
      }
    }

    const result = renderMarkdownTablePage({
      columns,
      rows: rowGenerator(),
      start,
      maxBytes,
      cursorPrefix: "row:",
    });

    return {
      ...result,
      ...(filterApplied !== undefined ? { filterApplied } : {}),
    };
  },
};

export default excelExtractor;

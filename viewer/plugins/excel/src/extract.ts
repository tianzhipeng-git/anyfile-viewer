import type { WorkBook } from "xlsx";
import {
  AgentError,
  HARD_READ_MAX_BYTES,
  abortError,
  isViewerAbortError,
  parsePositionCursor,
  renderMarkdownTablePage,
  truncateUtf8,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import {
  ExcelWorkbookError,
  MAX_FILE_BYTES,
  MAX_PARSED_CELLS,
  columnLabel,
  getDenseData,
  hasZipSignature,
  parseDenseWorkbook,
  readDenseRow,
  requiresZipContainer,
  type SheetMetrics,
} from "./workbook";

const PLUGIN_ID = "excel-workbook";

function mapError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  if (error instanceof ExcelWorkbookError) {
    throw new AgentError(error.code, error.message, { pluginId: PLUGIN_ID, cause: error });
  }
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "Failed to parse spreadsheet workbook.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

async function loadWorkbook(
  context: ExtractContext,
): Promise<{ workbook: WorkBook; sheets: SheetMetrics[]; byName: Map<string, SheetMetrics> }> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > MAX_FILE_BYTES) {
    throw new AgentError("resource-limit", "Workbook exceeds the 128 MiB extraction limit.", { pluginId: PLUGIN_ID });
  }
  if (requiresZipContainer(context.file.name)) {
    const header = await context.source.read(0, Math.min(4, context.source.size), context.signal);
    if (context.signal.aborted) throw abortError();
    if (!hasZipSignature(header)) {
      throw new AgentError("invalid-file", "File is not a valid ZIP-based spreadsheet workbook.", { pluginId: PLUGIN_ID });
    }
  }
  const bytes = await context.source.read(0, context.source.size, context.signal);
  if (context.signal.aborted) throw abortError();
  try {
    const { workbook, sheets } = parseDenseWorkbook(
      bytes,
      `Workbook exceeds the ${MAX_PARSED_CELLS} populated cell or worksheet limit.`,
    );
    const byName = new Map(sheets.map((s) => [s.name, s]));
    return { workbook, sheets, byName };
  } catch (error) {
    mapError(error);
  }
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
    const { workbook, sheets } = await loadWorkbook(context);
    const targets: TargetEntry[] = sheets.map((sheet) => ({
      id: `sheet:${encodeURIComponent(sheet.name)}`,
      title: sheet.name,
      kind: "sheet",
      size: sheet.rowCount,
    }));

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
    const { workbook, byName } = await loadWorkbook(context);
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
    const metrics = byName.get(sheetName);
    if (!metrics || metrics.rowCount === 0 || metrics.columnCount === 0) {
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

    if (start > metrics.rowCount) {
      throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
    }

    const data = getDenseData(sheet);
    const columns = ["Row", ...Array.from({ length: metrics.columnCount }, (_, index) => columnLabel(index + 1))];

    function* rowGenerator(): Generator<readonly string[] | null> {
      for (let index = start; index < metrics!.rowCount; index += 1) {
        const formatted = [String(index + 1), ...readDenseRow(data, index, metrics!.columnCount)];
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

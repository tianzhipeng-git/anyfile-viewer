import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { WorkBook } from "xlsx";
import { entryBasename, resolveZipEntryMatch } from "@anyfile/viewer-zip/entry-path";
import { openBookZip, ProtectedBookError, type BookZip } from "@anyfile/viewer-zip/zip-source";
import {
  AgentError,
  HARD_READ_MAX_BYTES,
  ViewerError,
  abortError,
  assertReadOnlySqliteSql,
  createSessionExtractor,
  isViewerAbortError,
  mapExtractorError,
  parsePositionCursor,
  quoteSqliteIdent,
  renderMarkdownTablePage,
  truncateUtf8,
  type ExtractContext,
  type ExtractedEntryFile,
  type ExtractorSession,
  type InspectPayload,
  type QueryParams,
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
  deriveSheetTableSchema,
  getDenseData,
  hasZipSignature,
  parseDenseWorkbook,
  readDenseRow,
  requiresZipContainer,
  toSqliteCellValue,
  type SheetMetrics,
  type SqliteCellValue,
} from "./workbook";

const PLUGIN_ID = "excel-workbook";
const ABORT_CHECK_ROW_STRIDE = 2048;
const ENTRY_PREFIX = "entry:";
const MAX_ENTRY_TARGETS = 50;

interface EmbeddedFile {
  readonly path: string;
  readonly size: number;
}

function mapError(error: unknown): never {
  return mapExtractorError(error, PLUGIN_ID, {
    preserveErrorMessage: true,
    fallbackMessage: "Failed to parse spreadsheet workbook.",
    classify(err) {
      if (err instanceof ProtectedBookError) {
        return new AgentError("encrypted-file", "Password-protected workbooks are not supported.", {
          pluginId: PLUGIN_ID,
          cause: err,
        });
      }
      if (err instanceof ViewerError) {
        return new AgentError(
          err.code === "resource-limit" ? "resource-limit" : "invalid-file",
          err.code === "resource-limit"
            ? "Workbook exceeds the ZIP expansion limit."
            : "File is not a readable ZIP-based spreadsheet workbook.",
          { pluginId: PLUGIN_ID, cause: err },
        );
      }
      if (err instanceof ExcelWorkbookError) {
        return new AgentError(err.code, err.message, { pluginId: PLUGIN_ID, cause: err });
      }
      return undefined;
    },
  });
}

async function loadWorkbook(
  context: ExtractContext,
): Promise<{ workbook: WorkBook; sheets: SheetMetrics[]; byName: Map<string, SheetMetrics>; isZip: boolean }> {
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
  const isZip = hasZipSignature(bytes);
  try {
    const { workbook, sheets } = parseDenseWorkbook(
      bytes,
      `Workbook exceeds the ${MAX_PARSED_CELLS} populated cell or worksheet limit.`,
      context.file.name,
    );
    const byName = new Map(sheets.map((s) => [s.name, s]));
    return { workbook, sheets, byName, isZip };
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

function materializeSheetsToSqlite(
  db: DatabaseSync,
  workbook: WorkBook,
  targetSheets: readonly SheetMetrics[],
  signal: AbortSignal,
): void {
  db.exec("BEGIN");
  try {
    for (const metrics of targetSheets) {
      if (signal.aborted) throw abortError();
      const sheet = workbook.Sheets[metrics.name];
      const schema = deriveSheetTableSchema(sheet, metrics);
      if (schema.columns.length === 0) continue;

      const tableIdent = quoteSqliteIdent(metrics.name);
      const colDefs = schema.columns.map(quoteSqliteIdent).join(", ");
      db.exec(`CREATE TABLE ${tableIdent} (${colDefs})`);

      const placeholders = schema.columns.map(() => "?").join(", ");
      const insert = db.prepare(`INSERT INTO ${tableIdent} VALUES (${placeholders})`);
      const data = getDenseData(sheet);
      const values = new Array<SqliteCellValue>(schema.columns.length);

      for (let r = schema.startRowIndex; r < metrics.rowCount; r += 1) {
        if ((r & (ABORT_CHECK_ROW_STRIDE - 1)) === 0 && signal.aborted) {
          throw abortError();
        }
        const row = data?.[r];
        for (let c = 0; c < schema.columns.length; c += 1) {
          values[c] = toSqliteCellValue(row?.[c]);
        }
        insert.run(...values);
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Ignore rollback errors during cleanup.
    }
    throw error;
  }
}

function listEmbeddedFiles(archive: BookZip, limit = Infinity): { files: EmbeddedFile[]; truncated: boolean } {
  const files: EmbeddedFile[] = [];
  let truncated = false;
  for (const [name, entry] of archive.entries) {
    if (entry.directory) continue;
    const lower = name.toLowerCase();
    if (lower === "mimetype" || lower.endsWith(".xml") || lower.endsWith(".rels") || lower.endsWith(".rdf")) {
      continue;
    }
    if (files.length >= limit) {
      truncated = true;
      break;
    }
    files.push({ path: name, size: entry.uncompressedSize });
  }
  return { files, truncated };
}

async function archiveEmbeddedFiles(
  context: ExtractContext,
  isZip: boolean,
  signal: AbortSignal,
): Promise<{ files: EmbeddedFile[]; truncated: boolean }> {
  if (!isZip) return { files: [], truncated: false };
  let archive: BookZip | undefined;
  try {
    archive = await openBookZip(context.file, signal);
    return listEmbeddedFiles(archive, MAX_ENTRY_TARGETS);
  } catch (error) {
    return mapError(error);
  } finally {
    await archive?.dispose();
  }
}

async function readEmbeddedEntry(
  context: ExtractContext,
  isZip: boolean,
  params: { readonly entry: string; readonly maxBytes: number },
  signal: AbortSignal,
): Promise<ExtractedEntryFile> {
  if (!isZip) {
    throw new AgentError("target-not-found", `Workbook embedded file not found: "${params.entry}".`, {
      pluginId: PLUGIN_ID,
    });
  }
  let archive: BookZip | undefined;
  try {
    archive = await openBookZip(context.file, signal);
    const match = resolveZipEntryMatch(listEmbeddedFiles(archive).files, params.entry, { prefix: ENTRY_PREFIX });
    if (!match) {
      throw new AgentError("target-not-found", `Workbook embedded file not found: "${params.entry}".`, {
        pluginId: PLUGIN_ID,
      });
    }
    if (match.size > params.maxBytes) {
      throw new AgentError(
        "resource-limit",
        `Workbook embedded file "${match.path}" exceeds the ${params.maxBytes} byte extraction limit.`,
        { pluginId: PLUGIN_ID },
      );
    }
    const bytes = await archive.read(match.path, params.maxBytes, signal);
    return { name: entryBasename(match.path), bytes };
  } catch (error) {
    return mapError(error);
  } finally {
    await archive?.dispose();
  }
}

async function openExcelSession(context: ExtractContext): Promise<ExtractorSession> {
  const { workbook, sheets, byName, isZip } = await loadWorkbook(context);
  const fileSize = context.source.size;

  return {
    async inspect(signal: AbortSignal): Promise<InspectPayload> {
      if (signal.aborted) throw abortError();
      const targets: TargetEntry[] = sheets.map((sheet) => ({
        id: `sheet:${encodeURIComponent(sheet.name)}`,
        title: sheet.name,
        kind: "sheet",
        size: sheet.rowCount,
      }));
      const embedded = await archiveEmbeddedFiles(context, isZip, signal);
      for (const file of embedded.files) {
        targets.push({
          id: `${ENTRY_PREFIX}${file.path}`,
          title: file.path,
          kind: "entry",
          size: file.size,
        });
      }
      const sheetSchemas = sheets.map((sheet) => {
        const schema = deriveSheetTableSchema(workbook.Sheets[sheet.name], sheet);
        return {
          name: schema.name,
          rows: schema.rowCount,
          dataRows: schema.dataRowCount,
          columnCount: schema.columnCount,
          hasHeaderRow: schema.hasHeaderRow,
          columns: [...schema.columns],
        };
      });

      return {
        metadata: {
          sizeBytes: fileSize,
          sheetCount: workbook.SheetNames.length,
          sheetNames: workbook.SheetNames,
          sheets: sheetSchemas,
          embeddedFileCount: embedded.files.length,
        },
        targets,
        ...(embedded.truncated ? { targetsTruncated: true } : {}),
      };
    },

    async read(params: ReadParams, signal: AbortSignal): Promise<ReadResult> {
      if (signal.aborted) throw abortError();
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

    async query(params: QueryParams, signal: AbortSignal): Promise<ReadResult> {
      if (signal.aborted) throw abortError();
      const sql = assertReadOnlySqliteSql(params.sql, PLUGIN_ID);
      const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
      const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);

      let targetSheets: readonly SheetMetrics[];
      if (params.target !== undefined) {
        const sheetName = resolveSheetName(workbook, params.target);
        const metrics = sheetName ? byName.get(sheetName) : undefined;
        targetSheets = metrics ? [metrics] : [];
      } else {
        targetSheets = sheets;
      }

      const db = new DatabaseSync(":memory:", { allowExtension: false, readBigInts: true });
      try {
        materializeSheetsToSqlite(db, workbook, targetSheets, signal);
        db.exec("PRAGMA query_only = ON");

        let statement: StatementSync;
        try {
          statement = db.prepare(sql);
        } catch (error) {
          const message = error instanceof Error ? error.message : "Invalid SQL query.";
          const code = /readonly|attempt to write|not authorized/i.test(message)
            ? "unsupported-capability"
            : "invalid-argument";
          throw new AgentError(code, message, { pluginId: PLUGIN_ID, cause: error });
        }

        statement.setReturnArrays(true);
        const columns = statement.columns().map((column) => column.name);
        if (columns.length === 0) {
          return { content: "(statement returned no columns)", contentType: "markdown", truncated: false };
        }

        function* rows() {
          let index = 0;
          try {
            for (const cells of statement.iterate() as Iterable<unknown[]>) {
              if (signal.aborted) throw abortError();
              if (index++ < start) continue;
              yield cells;
            }
          } catch (error) {
            if (isViewerAbortError(error)) throw error;
            const message = error instanceof Error ? error.message : "SQL query execution failed.";
            const code = /readonly|attempt to write|not authorized/i.test(message)
              ? "unsupported-capability"
              : "invalid-file";
            throw new AgentError(code, message, { pluginId: PLUGIN_ID, cause: error });
          }
        }

        return renderMarkdownTablePage({
          columns,
          rows: rows(),
          start,
          maxBytes,
          cursorPrefix: "row:",
        });
      } finally {
        db.close();
      }
    },

    openEntry: (params, signal) => readEmbeddedEntry(context, isZip, params, signal),

    dispose() {},
  };
}

const excelExtractor: StructuredExtractor = createSessionExtractor(openExcelSession, {
  query: true,
  openEntry: true,
});

export default excelExtractor;

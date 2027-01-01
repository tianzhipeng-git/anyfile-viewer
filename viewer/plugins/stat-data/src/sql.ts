import { DatabaseSync, type StatementSync } from "node:sqlite";
import {
  AgentError,
  HARD_READ_MAX_BYTES,
  abortError,
  isViewerAbortError,
  quoteSqliteIdent,
  renderMarkdownTablePage,
  type JsonValue,
  type ReadResult,
} from "@anyfile/viewer-protocol";
import { sqlColumnType, toSqlValue } from "./format-value";
import type { StatFormat, StatSchema, StatValue, StatVariable } from "./types";

export const STAT_PLUGIN_ID = "statistical-data";
export const MAX_SQL_COLUMNS = 2_000;
export const MAX_SQL_CELLS = 1_000_000;
const MAX_METADATA_COLUMNS = 500;
const SQL_CHUNK_CELLS = 100_000;
const ABORT_CHECK_ROW_STRIDE = 2048;

export type StatQueryScope = "all" | "data" | "variables" | "value_labels";

export interface StatSqlSource {
  readonly format: StatFormat;
  readonly schema: StatSchema;
  rows(offset: number, limit: number): StatValue[][];
}

/** Deduplicates variable names case-insensitively to satisfy SQLite column uniqueness. */
export function deriveDataColumnNames(variables: readonly StatVariable[]): string[] {
  const seen = new Map<string, number>();
  return variables.map((variable, index) => {
    const base = variable.name.trim() || `col_${index + 1}`;
    const key = base.toLowerCase();
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    if (count === 1) return base;
    let suffix = count;
    while (seen.has(`${key}_${suffix}`)) suffix += 1;
    const candidate = `${base}_${suffix}`;
    seen.set(candidate.toLowerCase(), 1);
    return candidate;
  });
}

export function buildTableSummaries(format: StatFormat, schema: StatSchema): JsonValue[] {
  const columnNames = deriveDataColumnNames(schema.variables);
  const columnsTruncated = columnNames.length > MAX_METADATA_COLUMNS;
  const dataColumns = columnNames
    .slice(0, MAX_METADATA_COLUMNS)
    .map((name, index) => `${name}:${sqlColumnType(format, schema.variables[index]!)}`);

  const tables: JsonValue[] = [
    {
      name: "data",
      rows: schema.meta.rows >= 0 ? schema.meta.rows : null,
      columns: dataColumns,
      ...(columnsTruncated ? { columnsTruncated: true } : {}),
    },
    {
      name: "variables",
      rows: schema.variables.length,
      columns: ["name:TEXT", "label:TEXT", "format:TEXT", "type:TEXT", "value_labels:TEXT"],
    },
  ];
  if (schema.labels.length > 0) {
    const labelRows = schema.labels.reduce((sum, set) => sum + set.values.length, 0);
    tables.push({
      name: "value_labels",
      rows: labelRows,
      columns: ["label_set:TEXT", "value:ANY", "label:TEXT"],
    });
  }
  return tables;
}

export function resolveQueryScope(target: string | undefined, schema: StatSchema): StatQueryScope {
  if (target === undefined) return "all";
  if (target === "data") return "data";
  if (target === "variables") return "variables";
  if ((target === "value-labels" || target === "value_labels") && schema.labels.length > 0) {
    return "value_labels";
  }
  throw new AgentError("target-not-found", `Unknown statistical data SQL target: "${target}".`, {
    pluginId: STAT_PLUGIN_ID,
  });
}

function toLabelSqlValue(value: StatValue): number | string | null {
  if (value === null) return null;
  if (typeof value === "object") return `.${value.t}`;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  return value;
}

export function createStatSqliteDb(
  source: StatSqlSource,
  scope: StatQueryScope,
  signal: AbortSignal,
): DatabaseSync {
  const { format, schema } = source;
  const includeData = scope === "all" || scope === "data";
  if (includeData) {
    const colCount = schema.variables.length;
    if (colCount > MAX_SQL_COLUMNS) {
      throw new AgentError(
        "resource-limit",
        `Dataset has ${colCount} variables, exceeding the ${MAX_SQL_COLUMNS} column SQL limit.`,
        { pluginId: STAT_PLUGIN_ID },
      );
    }
    if (schema.meta.rows >= 0 && schema.meta.rows * colCount > MAX_SQL_CELLS) {
      throw new AgentError(
        "resource-limit",
        `Dataset exceeds the ${MAX_SQL_CELLS} cell SQL query limit (${schema.meta.rows} rows × ${colCount} variables).`,
        { pluginId: STAT_PLUGIN_ID },
      );
    }
  }

  const db = new DatabaseSync(":memory:", { allowExtension: false, readBigInts: true });
  try {
    db.exec("BEGIN");
    try {
      if (scope === "all" || scope === "variables") {
        if (signal.aborted) throw abortError();
        db.exec(
          'CREATE TABLE "variables" ("name" TEXT, "label" TEXT, "format" TEXT, "type" TEXT, "value_labels" TEXT)',
        );
        const insertVar = db.prepare('INSERT INTO "variables" VALUES (?, ?, ?, ?, ?)');
        for (const v of schema.variables) {
          insertVar.run(v.name, v.label, v.format, v.string ? "string" : "numeric", v.labels);
        }
      }

      if ((scope === "all" || scope === "value_labels") && schema.labels.length > 0) {
        if (signal.aborted) throw abortError();
        db.exec('CREATE TABLE "value_labels" ("label_set" TEXT, "value", "label" TEXT)');
        const insertLabel = db.prepare('INSERT INTO "value_labels" VALUES (?, ?, ?)');
        for (const set of schema.labels) {
          for (const [value, label] of set.values) {
            insertLabel.run(set.name, toLabelSqlValue(value), label);
          }
        }
      }

      if (includeData) {
        const colNames = deriveDataColumnNames(schema.variables);
        const colCount = colNames.length;
        const colDefs = colNames
          .map((name, index) => `${quoteSqliteIdent(name)} ${sqlColumnType(format, schema.variables[index]!)}`)
          .join(", ");
        db.exec(`CREATE TABLE "data" (${colDefs})`);

        const placeholders = colNames.map(() => "?").join(", ");
        const insertRow = db.prepare(`INSERT INTO "data" VALUES (${placeholders})`);
        const values = new Array<number | string | null>(colCount);
        const chunkRows = Math.max(1, Math.min(10_000, Math.floor(SQL_CHUNK_CELLS / Math.max(1, colCount))));
        const maxRows = Math.floor(MAX_SQL_CELLS / Math.max(1, colCount));

        let offset = 0;
        for (;;) {
          if (signal.aborted) throw abortError();
          const remaining = maxRows - offset;
          const requestLimit = Math.min(chunkRows, remaining + 1);
          const chunk = source.rows(offset, requestLimit);
          if (offset + chunk.length > maxRows) {
            throw new AgentError(
              "resource-limit",
              `Dataset exceeds the ${MAX_SQL_CELLS} cell SQL query limit.`,
              { pluginId: STAT_PLUGIN_ID },
            );
          }
          for (let r = 0; r < chunk.length; r += 1) {
            if (((offset + r) & (ABORT_CHECK_ROW_STRIDE - 1)) === 0 && signal.aborted) {
              throw abortError();
            }
            const row = chunk[r]!;
            for (let c = 0; c < colCount; c += 1) {
              values[c] = toSqlValue(format, schema.variables[c]!, row[c] ?? null);
            }
            insertRow.run(...values);
          }
          offset += chunk.length;
          if (chunk.length < requestLimit) break;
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

    db.exec("PRAGMA query_only = ON");
    return db;
  } catch (error) {
    try {
      db.close();
    } catch {
      // Ignore close errors during initialization failure.
    }
    throw error;
  }
}

export function executeStatSqlQuery(
  db: DatabaseSync,
  sql: string,
  start: number,
  maxBytes: number,
  signal: AbortSignal,
): ReadResult {
  const boundedMaxBytes = Math.min(maxBytes, HARD_READ_MAX_BYTES);
  let statement: StatementSync;
  try {
    statement = db.prepare(sql);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid SQL query.";
    const code = /readonly|attempt to write|not authorized/i.test(message)
      ? "unsupported-capability"
      : "invalid-argument";
    throw new AgentError(code, message, { pluginId: STAT_PLUGIN_ID, cause: error });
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
      throw new AgentError(code, message, { pluginId: STAT_PLUGIN_ID, cause: error });
    }
  }

  return renderMarkdownTablePage({
    columns,
    rows: rows(),
    start,
    maxBytes: boundedMaxBytes,
    cursorPrefix: "row:",
  });
}

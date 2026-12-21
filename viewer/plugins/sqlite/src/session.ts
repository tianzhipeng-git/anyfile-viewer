import initSqlJs from "sql.js";
import { assertReadOnlySqliteSql, quoteSqliteIdent, readStreamBounded } from "@anyfile/viewer-protocol";

const MAX_FILE_BYTES = 256 * 1024 * 1024;

export type SQLitePage = {
  readonly columns: readonly { name: string; type?: string }[];
  readonly rows: readonly (readonly string[])[];
  readonly hasMore: boolean;
};

export interface SQLiteSession {
  readonly tables: readonly string[];
  query(table: string, offset: number, limit: number): Promise<SQLitePage>;
  executeSql(sql: string, offset: number, limit: number): Promise<SQLitePage>;
  dispose(): Promise<void>;
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Uint8Array) {
    return Array.from(value, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  return String(value);
}

async function readFileBytes(file: File, signal: AbortSignal) {
  if (file.size > MAX_FILE_BYTES) throw new RangeError("SQLite file exceeds the 256 MiB limit");
  return readStreamBounded(file.stream(), MAX_FILE_BYTES, signal);
}

const SQLJS_ASSET_ROOT = "/vendor/sqljs/1.14.2";

export async function createSQLiteSession(file: File, signal: AbortSignal): Promise<SQLiteSession> {
  const SQL = await initSqlJs({
    locateFile: () => `${SQLJS_ASSET_ROOT}/sql-wasm.wasm`,
  });
  if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
  const database = new SQL.Database(await readFileBytes(file, signal));
  database.run("PRAGMA query_only = ON;");
  let disposed = false;
  const tables = database.exec(`
    SELECT name
    FROM sqlite_master
    WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `)[0]?.values.map(([name]) => String(name)) ?? [];
  if (tables.length === 0) {
    database.close();
    throw new Error("The SQLite database contains no tables");
  }

  return {
    tables,
    async query(table, offset, limit) {
      if (disposed || signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
      if (!tables.includes(table)) throw new Error("Unknown SQLite table");
      const identifier = quoteSqliteIdent(table);
      const typeRows = database.exec(`PRAGMA table_info(${identifier})`)[0]?.values ?? [];
      const result = database.exec(
        `SELECT * FROM ${identifier} LIMIT ${limit + 1} OFFSET ${offset}`,
      )[0];
      const rows = result?.values ?? [];
      return {
        columns: (result?.columns ?? typeRows.map((row) => String(row[1]))).map((name, index) => ({
          name,
          type: String(typeRows[index]?.[2] || "UNKNOWN"),
        })),
        rows: rows.slice(0, limit).map((row) => row.map(formatValue)),
        hasMore: rows.length > limit,
      };
    },
    async executeSql(rawSql, offset, limit) {
      if (disposed || signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
      const sql = assertReadOnlySqliteSql(rawSql, "sqlite-database");
      const statement = database.prepare(sql);
      try {
        const columns = statement.getColumnNames().map((name) => ({ name }));
        for (let skipped = 0; skipped < offset; skipped += 1) {
          if (disposed || signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
          if (!statement.step()) {
            return { columns, rows: [], hasMore: false };
          }
        }
        const rows: string[][] = [];
        while (rows.length < limit && statement.step()) {
          if (disposed || signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
          rows.push(statement.get().map(formatValue));
        }
        const hasMore = statement.step();
        return { columns, rows, hasMore };
      } finally {
        statement.free();
      }
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      database.close();
    },
  };
}

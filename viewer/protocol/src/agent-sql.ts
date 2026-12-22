import { AgentError } from "./agent";
import { assertReadOnlySqlQuery, type ReadOnlySqlDialect } from "./read-only-sql";

const ARG_READ_ONLY_PRAGMAS = [
  "table_info",
  "table_xinfo",
  "table_list",
  "index_list",
  "index_info",
  "index_xinfo",
  "foreign_key_list",
];

const NO_ARG_READ_ONLY_PRAGMAS = [
  "database_list",
  "collation_list",
  "compile_options",
  "function_list",
  "module_list",
  "pragma_list",
  "encoding",
  "page_size",
  "page_count",
  "freelist_count",
  "schema_version",
  "user_version",
  "application_id",
  "journal_mode",
  "data_version",
];

const WRITE_SQL_PATTERN =
  /\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|ATTACH|DETACH|VACUUM|REINDEX)\b|\bREPLACE\s+INTO\b/i;

/** Quotes a SQLite identifier with double quotes, doubling any embedded quotes. */
export function quoteSqliteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/**
 * Strips SQL comments and string/identifier literal bodies into spaces while
 * rejecting multi-statement batches (semicolons outside literals/comments).
 */
function sanitizeSqliteSqlForInspection(sql: string, pluginId?: string): string {
  let out = "";
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "-" && next === "-") {
      const nl = sql.indexOf("\n", i + 2);
      out += " ";
      if (nl === -1) break;
      i = nl;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      out += " ";
      if (end === -1) break;
      i = end + 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      out += " ";
      i += 1;
      while (i < sql.length) {
        if (sql[i] === ch) {
          if (sql[i + 1] === ch) {
            i += 2;
            continue;
          }
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === "[") {
      const end = sql.indexOf("]", i + 1);
      out += " ";
      if (end === -1) break;
      i = end;
      continue;
    }
    if (ch === ";") {
      throw new AgentError("unsupported-capability", "Multiple SQL statements are not allowed.", {
        pluginId,
      });
    }
    out += ch;
  }
  return out.trim();
}

/** SQLite dialect rules fed to the shared read-only SQL guard. */
export const SQLITE_READ_ONLY_DIALECT: ReadOnlySqlDialect = {
  sanitize: sanitizeSqliteSqlForInspection,
  firstWords: ["SELECT", "WITH", "EXPLAIN", "VALUES"],
  writePattern: WRITE_SQL_PATTERN,
  explain: { skipWriteCheck: true },
  pragmas: { arg: ARG_READ_ONLY_PRAGMAS, noArg: NO_ARG_READ_ONLY_PRAGMAS },
};

/**
 * Validates that a SQLite SQL string is a single read-only statement
 * (`SELECT`, `WITH`, `EXPLAIN`, `VALUES`, or an allowlisted read-only `PRAGMA`).
 */
export function assertReadOnlySqliteSql(rawSql: string, pluginId?: string): string {
  return assertReadOnlySqlQuery(rawSql, SQLITE_READ_ONLY_DIALECT, pluginId).sql;
}

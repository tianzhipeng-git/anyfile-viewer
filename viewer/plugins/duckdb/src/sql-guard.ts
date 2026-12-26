import { AgentError, assertReadOnlySqlQuery, type ReadOnlySqlDialect } from "@anyfile/viewer-protocol";

export const PLUGIN_ID = "duckdb-data";

/** Strips comments and quoted literals (single, double, dollar-quoted) and rejects statement batches. */
function duckdbCodeOnly(sql: string): string {
  const stripped = sql.replace(
    /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*(?:'|$)|"(?:[^"]|"")*(?:"|$)|\$([A-Za-z_]\w*)?\$[\s\S]*?(?:\$\1\$|$)/g,
    " ",
  );
  if (stripped.includes(";")) {
    throw new AgentError("unsupported-capability", "Multiple SQL statements are not allowed.", { pluginId: PLUGIN_ID });
  }
  return stripped.trim();
}

const READ_ONLY_FIRST_WORDS = ["SELECT", "WITH", "FROM", "VALUES", "DESCRIBE", "SHOW", "SUMMARIZE", "EXPLAIN"];
const WRITE_SQL_PATTERN =
  /(?:^|[()]\s*)(INSERT|UPDATE|DELETE|MERGE|TRUNCATE|CREATE|DROP|ALTER|ATTACH|DETACH|COPY|EXPORT|IMPORT|INSTALL|LOAD|SET|RESET|PRAGMA|CALL|CHECKPOINT|VACUUM)\b(?!\s*\))/i;

/** DuckDB dialect rules fed to the shared read-only SQL guard. */
export const DUCKDB_READ_ONLY_DIALECT: ReadOnlySqlDialect = {
  sanitize: duckdbCodeOnly,
  firstWords: READ_ONLY_FIRST_WORDS,
  leadingParenthesis: true,
  explain: { innerFirstWords: READ_ONLY_FIRST_WORDS },
  writePattern: WRITE_SQL_PATTERN,
};

/** Returns the statement without trailing semicolons, or throws for anything but a single read-only query. */
export function assertReadOnlySql(rawSql: string): { readonly sql: string; readonly firstWord: string } {
  return assertReadOnlySqlQuery(rawSql, DUCKDB_READ_ONLY_DIALECT, PLUGIN_ID);
}

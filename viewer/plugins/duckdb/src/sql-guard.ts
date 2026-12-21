import { AgentError } from "@anyfile/viewer-protocol";

export const PLUGIN_ID = "duckdb-data";

/** Strips comments and quoted literals (single, double, dollar-quoted) and rejects statement batches. */
function codeOnly(sql: string): string {
  const stripped = sql.replace(
    /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*(?:'|$)|"(?:[^"]|"")*(?:"|$)|\$([A-Za-z_]\w*)?\$[\s\S]*?(?:\$\1\$|$)/g,
    " ",
  );
  if (stripped.includes(";")) {
    throw new AgentError("unsupported-capability", "Multiple SQL statements are not allowed.", { pluginId: PLUGIN_ID });
  }
  return stripped.trim();
}

const READ_ONLY_FIRST_WORDS = new Set(["SELECT", "WITH", "FROM", "VALUES", "DESCRIBE", "SHOW", "SUMMARIZE", "EXPLAIN"]);
const WRITE_SQL_PATTERN =
  /(?:^|[()]\s*)(INSERT|UPDATE|DELETE|MERGE|TRUNCATE|CREATE|DROP|ALTER|ATTACH|DETACH|COPY|EXPORT|IMPORT|INSTALL|LOAD|SET|RESET|PRAGMA|CALL|CHECKPOINT|VACUUM)\b(?!\s*\))/i;

/** Returns the statement without trailing semicolons, or throws for anything but a single read-only query. */
export function assertReadOnlySql(rawSql: string): { readonly sql: string; readonly firstWord: string } {
  const sql = rawSql.trim().replace(/;+\s*$/, "");
  if (!sql) throw new AgentError("invalid-argument", "SQL query cannot be empty.", { pluginId: PLUGIN_ID });
  const code = codeOnly(sql);
  const firstWord = /^\(*\s*([A-Za-z]+)/.exec(code)?.[1]?.toUpperCase() ?? "";
  let innerCode = code;
  if (firstWord === "EXPLAIN") {
    innerCode = code.replace(/^EXPLAIN(?:\s+ANALYZE)?(?:\s*\([^)]*\))?\s+/i, "");
    const explainedWord = /^\(*\s*([A-Za-z]+)/.exec(innerCode)?.[1]?.toUpperCase() ?? "";
    if (!READ_ONLY_FIRST_WORDS.has(explainedWord)) {
      throw new AgentError("unsupported-capability", `Only read-only SQL queries are permitted (rejected "EXPLAIN ${explainedWord || "unknown"}").`, {
        pluginId: PLUGIN_ID,
      });
    }
  }
  if (!READ_ONLY_FIRST_WORDS.has(firstWord) || WRITE_SQL_PATTERN.test(innerCode)) {
    throw new AgentError("unsupported-capability", `Only read-only SQL queries are permitted (rejected "${firstWord || "unknown"}").`, {
      pluginId: PLUGIN_ID,
    });
  }
  return { sql, firstWord };
}

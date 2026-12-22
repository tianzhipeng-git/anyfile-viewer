import { AgentError } from "./agent";

/** How `EXPLAIN <stmt>` is validated for a dialect. */
export interface ExplainPolicy {
  /** Validate the explained statement's leading keyword against this allowlist (DuckDB). */
  readonly innerFirstWords?: readonly string[];
  /** Skip the write-keyword check for the explained statement (SQLite legacy behaviour). */
  readonly skipWriteCheck?: boolean;
}

/**
 * Dialect-specific knobs for the shared read-only SQL guard. SQLite (node:sqlite)
 * and DuckDB share the same flow — strip literals/comments, reject statement
 * batches, then allowlist the leading keyword — but differ in literal syntax,
 * allowed leading keywords and write keywords.
 */
export interface ReadOnlySqlDialect {
  /** Replaces literal bodies and comments with spaces; throws on a statement batch. */
  readonly sanitize: (sql: string, pluginId?: string) => string;
  /** Uppercased leading keywords that may start a read-only statement. */
  readonly firstWords: readonly string[];
  /** Accept a statement wrapped in leading parentheses, e.g. `(SELECT 1)` (DuckDB). */
  readonly leadingParenthesis?: boolean;
  /** Write keywords rejected anywhere in the (sanitized) statement. */
  readonly writePattern: RegExp;
  /** EXPLAIN handling; omitted means `EXPLAIN <stmt>` is write-checked like any other. */
  readonly explain?: ExplainPolicy;
  /** SQLite-style `PRAGMA <name>` allowlist; omitted for dialects without PRAGMA. */
  readonly pragmas?: { readonly arg: readonly string[]; readonly noArg: readonly string[] };
}

/** Result of {@link assertReadOnlySqlQuery}: the trimmed statement and its leading keyword. */
export interface ReadOnlySqlQuery {
  readonly sql: string;
  /** Uppercased leading keyword (`SELECT`, `WITH`, `EXPLAIN`, …); empty when unknown. */
  readonly firstWord: string;
}

/** Returns the uppercased leading keyword, optionally tolerating leading parentheses. */
function leadingWord(code: string, dialect: ReadOnlySqlDialect): string | undefined {
  const match = /^\(*\s*([A-Za-z]+)/.exec(code);
  if (!match) return undefined;
  if (!dialect.leadingParenthesis && code.startsWith("(")) return undefined;
  return match[1]!.toUpperCase();
}

/** Removes trailing semicolons and rejects empty queries. */
function normalizeSql(rawSql: string, pluginId?: string): string {
  const sql = rawSql.trim().replace(/;+\s*$/, "");
  if (!sql) throw new AgentError("invalid-argument", "SQL query cannot be empty.", { pluginId });
  return sql;
}

/** Validates a SQLite-style read-only `PRAGMA` (name allowlist, no writes). */
function checkSqlitePragma(code: string, pragmas: NonNullable<ReadOnlySqlDialect["pragmas"]>, pluginId?: string): void {
  const match = /^PRAGMA\s+(?:[A-Za-z_][A-Za-z0-9_]*\.)?([A-Za-z_][A-Za-z0-9_]*)([\s\S]*)$/i.exec(code);
  const pragmaName = match?.[1]?.toLowerCase() ?? "";
  const rest = match?.[2]?.trim() ?? "";
  if (rest.includes("=")) {
    throw new AgentError("unsupported-capability", "Write PRAGMA statements are not allowed.", { pluginId });
  }
  if (pragmas.noArg.includes(pragmaName) && rest === "") return;
  if (pragmas.arg.includes(pragmaName) && (rest === "" || /^\([^()]*\)$/.test(rest))) return;
  throw new AgentError("unsupported-capability", `PRAGMA "${pragmaName || "unknown"}" is not permitted in read-only mode.`, {
    pluginId,
  });
}

/**
 * Validates that `rawSql` is a single read-only statement for the given dialect.
 * Strips literals/comments, rejects statement batches and write keywords, then
 * checks the leading keyword against the dialect allowlist.
 */
export function assertReadOnlySqlQuery(
  rawSql: string,
  dialect: ReadOnlySqlDialect,
  pluginId?: string,
): ReadOnlySqlQuery {
  const sql = normalizeSql(rawSql, pluginId);
  const code = dialect.sanitize(sql, pluginId);
  const firstWord = leadingWord(code, dialect) ?? "";

  if (dialect.pragmas && firstWord === "PRAGMA") {
    checkSqlitePragma(code, dialect.pragmas, pluginId);
    return { sql, firstWord };
  }

  if (!dialect.firstWords.includes(firstWord)) {
    throw new AgentError(
      "unsupported-capability",
      `Only read-only SQL queries are permitted (rejected "${firstWord || "unknown"}").`,
      { pluginId },
    );
  }

  let innerCode = code;
  let explainPolicy: ExplainPolicy | undefined;
  if (firstWord === "EXPLAIN") {
    innerCode = code.replace(/^EXPLAIN(?:\s+ANALYZE)?(?:\s*\([^)]*\))?\s+/i, "");
    explainPolicy = dialect.explain ?? {};
    if (explainPolicy.innerFirstWords) {
      const explainedWord = leadingWord(innerCode, dialect) ?? "";
      if (!explainPolicy.innerFirstWords.includes(explainedWord)) {
        throw new AgentError(
          "unsupported-capability",
          `Only read-only SQL queries are permitted (rejected "EXPLAIN ${explainedWord || "unknown"}").`,
          { pluginId },
        );
      }
    }
  }

  if (!explainPolicy?.skipWriteCheck && dialect.writePattern.test(innerCode)) {
    throw new AgentError("unsupported-capability", "Write SQL statements are not allowed.", { pluginId });
  }
  return { sql, firstWord };
}

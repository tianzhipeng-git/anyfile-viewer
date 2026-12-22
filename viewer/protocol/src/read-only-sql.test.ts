import { describe, expect, it } from "vitest";
import {
  AgentError,
  assertReadOnlySqlQuery,
  SQLITE_READ_ONLY_DIALECT,
  type ReadOnlySqlDialect,
} from "./index";

describe("shared read-only SQL guard", () => {
  it("returns the trimmed statement and its leading keyword", () => {
    expect(assertReadOnlySqlQuery("  SELECT name FROM items; ", SQLITE_READ_ONLY_DIALECT, "sqlite-database")).toEqual({
      sql: "SELECT name FROM items",
      firstWord: "SELECT",
    });
    expect(assertReadOnlySqlQuery("WITH x AS (SELECT 1) SELECT * FROM x", SQLITE_READ_ONLY_DIALECT)).toEqual({
      sql: "WITH x AS (SELECT 1) SELECT * FROM x",
      firstWord: "WITH",
    });
  });

  it("rejects empty queries with invalid-argument", () => {
    try {
      assertReadOnlySqlQuery("  ; ", SQLITE_READ_ONLY_DIALECT, "sqlite-database");
    } catch (error) {
      expect(error).toMatchObject({ code: "invalid-argument", pluginId: "sqlite-database" });
    }
  });

  it("rejects statements whose leading keyword is not in the dialect allowlist", () => {
    expect(() => assertReadOnlySqlQuery("DESCRIBE items", SQLITE_READ_ONLY_DIALECT)).toThrow(AgentError);
    expect(() => assertReadOnlySqlQuery("", SQLITE_READ_ONLY_DIALECT)).toThrow(AgentError);
  });

  it("is parameterized by the dialect: allowlisted first words and leading-parenthesis tolerance", () => {
    const mini: ReadOnlySqlDialect = {
      sanitize: (sql) => sql.trim(),
      firstWords: ["DESCRIBE"],
      leadingParenthesis: true,
      writePattern: /\bDELETE\b/i,
    };
    expect(assertReadOnlySqlQuery("DESCRIBE items", mini).firstWord).toBe("DESCRIBE");
    expect(() => assertReadOnlySqlQuery("SELECT 1", mini)).toThrow(AgentError);
    expect(assertReadOnlySqlQuery("(DESCRIBE items)", mini).firstWord).toBe("DESCRIBE");
    expect(() => assertReadOnlySqlQuery("(SELECT 1)", SQLITE_READ_ONLY_DIALECT)).toThrow(AgentError);
  });
});

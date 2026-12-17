import { describe, expect, it } from "vitest";
import { AgentError, assertReadOnlySqliteSql, quoteSqliteIdent } from "./index";

describe("agent-sql helpers", () => {
  it("quotes SQLite identifiers with embedded double quotes", () => {
    expect(quoteSqliteIdent("Sheet1")).toBe('"Sheet1"');
    expect(quoteSqliteIdent('Sales "Q1"')).toBe('"Sales ""Q1"""');
  });

  it("allows read-only SELECT, WITH, EXPLAIN, VALUES, and allowlisted PRAGMA queries", () => {
    expect(assertReadOnlySqliteSql("SELECT * FROM items;")).toBe("SELECT * FROM items");
    expect(assertReadOnlySqliteSql("WITH x AS (SELECT 1) SELECT * FROM x")).toBe("WITH x AS (SELECT 1) SELECT * FROM x");
    expect(assertReadOnlySqliteSql("EXPLAIN QUERY PLAN SELECT 1")).toBe("EXPLAIN QUERY PLAN SELECT 1");
    expect(assertReadOnlySqliteSql("VALUES (1, 2)")).toBe("VALUES (1, 2)");
    expect(assertReadOnlySqliteSql("PRAGMA table_info(users)")).toBe("PRAGMA table_info(users)");
    expect(assertReadOnlySqliteSql("PRAGMA table_list")).toBe("PRAGMA table_list");
    expect(assertReadOnlySqliteSql("SELECT ';' AS semi -- ; comment\nFROM items")).toBe(
      "SELECT ';' AS semi -- ; comment\nFROM items",
    );
  });

  it("rejects empty, multi-statement, write SQL, and non-read-only PRAGMAs", () => {
    expect(() => assertReadOnlySqliteSql("   ;  ", "test")).toThrow(AgentError);
    try {
      assertReadOnlySqliteSql("", "test");
    } catch (error) {
      expect(error).toMatchObject({ code: "invalid-argument", pluginId: "test" });
    }

    for (const blocked of [
      "DELETE FROM users",
      "INSERT INTO users VALUES (1)",
      "UPDATE users SET name = 'x'",
      "DROP TABLE users",
      "CREATE TABLE t (a INT)",
      "WITH x AS (SELECT 1) INSERT INTO users VALUES (1)",
      "SELECT 1; DROP TABLE users",
      "SELECT 1 -- '\n; DROP TABLE users",
      "PRAGMA journal_mode = WAL",
      "PRAGMA journal_mode(WAL)",
      "PRAGMA user_version(42)",
    ]) {
      expect(() => assertReadOnlySqliteSql(blocked, "test")).toThrow(AgentError);
      try {
        assertReadOnlySqliteSql(blocked, "test");
      } catch (error) {
        expect(error).toMatchObject({ code: "unsupported-capability", pluginId: "test" });
      }
    }
  });
});

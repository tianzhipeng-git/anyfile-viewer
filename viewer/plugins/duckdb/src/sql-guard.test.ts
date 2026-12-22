import { describe, expect, it } from "vitest";
import { assertReadOnlySql, DUCKDB_READ_ONLY_DIALECT } from "./sql-guard";
import { assertReadOnlySqlQuery } from "@anyfile/viewer-protocol";

describe("DuckDB read-only SQL guard", () => {
  it("allows DuckDB read-only leading keywords", () => {
    for (const sql of ["SELECT 1", "WITH x AS (SELECT 1) SELECT * FROM x", "DESCRIBE data", "SHOW TABLES", "SUMMARIZE data", "FROM data"]) {
      expect(assertReadOnlySql(sql).sql).toBe(sql);
    }
    expect(assertReadOnlySqlQuery("DESCRIBE data", DUCKDB_READ_ONLY_DIALECT).firstWord).toBe("DESCRIBE");
  });

  it("validates EXPLAIN and rejects write keywords", () => {
    expect(assertReadOnlySql("EXPLAIN SELECT 1").firstWord).toBe("EXPLAIN");
    expect(() => assertReadOnlySql("EXPLAIN DELETE FROM data")).toThrow(/read-only/i);
    for (const blocked of [
      "DELETE FROM data",
      "INSERT INTO data VALUES (1)",
      "COPY data TO 'out.csv'",
      "INSTALL httpfs",
      "SET enable_external_access = true",
      "SELECT 1; DROP TABLE data",
      "SELECT $$x$$; SET enable_external_access = true",
      "FROM people; DETACH source",
    ]) {
      expect(() => assertReadOnlySql(blocked), blocked).toThrow(/read-only|Multiple SQL/i);
    }
  });

  it("ignores write keywords inside dollar-quoted literals", () => {
    expect(assertReadOnlySql("SELECT $$DELETE$$ AS word FROM data").firstWord).toBe("SELECT");
  });

  it("accepts a parenthesized SELECT", () => {
    expect(assertReadOnlySql("(SELECT 1)").firstWord).toBe("SELECT");
  });
});

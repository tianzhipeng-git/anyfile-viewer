import { afterEach, describe, expect, it, vi } from "vitest";
import initSqlJs from "sql.js";

import { createSQLiteSession } from "./session";

vi.mock("sql.js", () => ({ default: vi.fn() }));

const mockedInitSqlJs = vi.mocked(initSqlJs);

afterEach(() => {
  vi.clearAllMocks();
});

function createMockSqlJs(rows: unknown[][], columns: string[] = ["id", "raw"]) {
  const run = vi.fn();
  const free = vi.fn();
  const close = vi.fn();
  const prepare = vi.fn(() => {
    let index = -1;
    return {
      getColumnNames: () => columns,
      step: () => {
        index += 1;
        return index < rows.length;
      },
      get: () => rows[index] ?? [],
      free,
    };
  });
  const exec = vi.fn((sql: string) => {
    if (sql.includes("sqlite_master")) return [{ columns: ["name"], values: [["products"]] }];
    if (sql.includes("PRAGMA table_info")) return [{ columns: ["cid", "name", "type"], values: [[0, "id", "INTEGER"]] }];
    return [{ columns: ["id"], values: [[1]] }];
  });
  class MockDatabase {
    run = run;
    exec = exec;
    prepare = prepare;
    close = close;
  }
  mockedInitSqlJs.mockResolvedValue({ Database: MockDatabase } as unknown as Awaited<ReturnType<typeof initSqlJs>>);
  return { run, prepare, free, close };
}

describe("SQLite session read-only SQL execution", () => {
  it("enables PRAGMA query_only, paginates executeSql, and rejects write statements", async () => {
    const mock = createMockSqlJs([
      [1, new Uint8Array([0xde, 0xad])],
      [2, "beta"],
      [3, null],
    ]);
    const session = await createSQLiteSession(new File([new Uint8Array([1, 2, 3])], "test.sqlite"), new AbortController().signal);
    expect(mock.run).toHaveBeenCalledWith("PRAGMA query_only = ON;");

    const page0 = await session.executeSql("SELECT id, raw FROM products;", 0, 2);
    expect(mock.prepare).toHaveBeenCalledWith("SELECT id, raw FROM products");
    expect(page0).toEqual({
      columns: [{ name: "id" }, { name: "raw" }],
      rows: [["1", "dead"], ["2", "beta"]],
      hasMore: true,
    });
    expect(mock.free).toHaveBeenCalledTimes(1);

    const page1 = await session.executeSql("SELECT id, raw FROM products", 2, 2);
    expect(page1).toEqual({
      columns: [{ name: "id" }, { name: "raw" }],
      rows: [["3", ""]],
      hasMore: false,
    });

    await expect(session.executeSql("DELETE FROM products", 0, 10)).rejects.toThrow(/read-only/i);
    await expect(session.executeSql("SELECT 1; DROP TABLE products", 0, 10)).rejects.toThrow(/Multiple SQL/i);
    await expect(session.executeSql("   ", 0, 10)).rejects.toThrow(/empty/i);

    await session.dispose();
    expect(mock.close).toHaveBeenCalledOnce();
  });
});

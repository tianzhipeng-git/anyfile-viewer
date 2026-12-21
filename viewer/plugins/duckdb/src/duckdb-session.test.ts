import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@duckdb/duckdb-wasm/dist/duckdb-browser.mjs", () => ({
  DuckDBDataProtocol: { BROWSER_FILEREADER: 1 },
  DuckDBAccessMode: { READ_ONLY: 1 },
}));
vi.mock("./duckdb-runtime", () => ({ createDuckDBRuntime: vi.fn() }));

import { createDuckDBRuntime } from "./duckdb-runtime";
import { createDuckDBSession } from "./duckdb-session";

const mockedCreateRuntime = vi.mocked(createDuckDBRuntime);

afterEach(() => {
  vi.clearAllMocks();
});

function fakeArrowTable(columns: { name: string; type: string }[], rows: unknown[][]) {
  return {
    numRows: rows.length,
    schema: { fields: columns },
    getChildAt: (colIndex: number) => ({
      get: (rowIndex: number) => rows[rowIndex]?.[colIndex],
    }),
  };
}

describe("DuckDB session read-only SQL execution", () => {
  it("exposes single-file datasets as view data, paginates SELECT/DESCRIBE, and blocks writes", async () => {
    const queries: string[] = [];
    const connection = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.startsWith("SELECT * FROM (SELECT name FROM data")) {
          return fakeArrowTable(
            [{ name: "name", type: "Utf8" }],
            [["Ada"], ["Grace"], ["Linus"]],
          );
        }
        if (sql === "DESCRIBE data") {
          return fakeArrowTable(
            [{ name: "column_name", type: "Utf8" }],
            [["name"], ["age"], ["city"]],
          );
        }
        return fakeArrowTable([], []);
      }),
      close: vi.fn(async () => undefined),
    };
    const db = {
      registerFileHandle: vi.fn(async () => undefined),
      open: vi.fn(async () => undefined),
      connect: vi.fn(async () => connection),
      terminate: vi.fn(async () => undefined),
    };
    mockedCreateRuntime.mockResolvedValue(db as unknown as Awaited<ReturnType<typeof createDuckDBRuntime>>);

    const session = await createDuckDBSession(new File(["name,age\nAda,36"], "people.csv"), new AbortController().signal);
    expect(queries.some((sql) => sql.startsWith('CREATE OR REPLACE VIEW "data" AS SELECT * FROM read_csv_auto'))).toBe(true);
    expect(queries).toContain("SET autoinstall_known_extensions = false");
    expect(queries).toContain("SET autoload_known_extensions = false");
    expect(session.defaultQuery("source", 100)).toBe("SELECT * FROM data LIMIT 100;");

    const selectPage = await session.executeSql("SELECT name FROM data;", 0, 2);
    expect(queries).toContain("SELECT * FROM (SELECT name FROM data) AS __anyfile_q LIMIT 3 OFFSET 0");
    expect(selectPage).toEqual({
      columns: [{ name: "name", type: "Utf8" }],
      rows: [["Ada"], ["Grace"]],
      hasMore: true,
    });

    const describePage = await session.executeSql("DESCRIBE data;", 1, 1);
    expect(describePage).toEqual({
      columns: [{ name: "column_name", type: "Utf8" }],
      rows: [["age"]],
      hasMore: true,
    });

    await expect(session.executeSql("DELETE FROM data", 0, 10)).rejects.toThrow(/read-only/i);
    await expect(session.executeSql("COPY data TO 'out.csv'", 0, 10)).rejects.toThrow(/read-only/i);
    await expect(session.executeSql("SELECT 1; DROP VIEW data", 0, 10)).rejects.toThrow(/Multiple SQL/i);

    await session.dispose();
    expect(db.terminate).toHaveBeenCalledOnce();
  });
});

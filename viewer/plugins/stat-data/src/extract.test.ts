// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AgentError, DEFAULT_READ_MAX_BYTES } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";
import { describe, expect, it } from "vitest";
import extractor from "./extract";
import { MAX_SQL_CELLS, MAX_SQL_COLUMNS, createStatSqliteDb, deriveDataColumnNames } from "./sql";
import type { StatSchema, StatVariable } from "./types";

const EXAMPLES = resolve(process.cwd(), "examples");

function createContext(fileName: string) {
  const filePath = resolve(EXAMPLES, fileName);
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, fileName, filePath),
    file: new File([bytes], fileName),
    vendor: createNodeVendorAssets(),
    signal: new AbortController().signal,
  };
}

describe("stat-data ./extract (ReadStat WASM in Node)", () => {
  it("passes extractor compliance on SPSS, Stata and SAS samples", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "iris.sav",
        filePath: resolve(EXAMPLES, "iris.sav"),
        targetId: "data",
        filter: "setosa",
        smallMaxBytes: 400,
        invalidBytes: new TextEncoder().encode("not a stat file"),
        sampleQuery: 'SELECT "Species", COUNT(*) AS n FROM data GROUP BY "Species" ORDER BY "Species"',
        writeQuery: 'DELETE FROM data',
      },
      {
        name: "sample.por",
        filePath: resolve(EXAMPLES, "sample.por"),
        targetId: "variables",
        sampleQuery: "SELECT COUNT(*) AS n FROM data",
      },
      {
        name: "stata14_118.dta",
        filePath: resolve(EXAMPLES, "stata14_118.dta"),
        sampleQuery: "SELECT name, type FROM variables LIMIT 5",
      },
      {
        name: "airline.sas7bdat",
        filePath: resolve(EXAMPLES, "airline.sas7bdat"),
        sampleQuery: 'SELECT COUNT(*) AS n FROM data',
      },
      {
        name: "paxraw_d_short.xpt",
        filePath: resolve(EXAMPLES, "paxraw_d_short.xpt"),
        sampleQuery: 'SELECT COUNT(*) AS n, MAX("PAXINTEN") AS peak FROM data',
      },
    ]);
  });

  it("reads labelled rows through BinarySource and pages filtered data by source row", async () => {
    const context = createContext("iris.sav");
    const inspected = await extractor.inspect(context);
    expect(inspected.metadata).toMatchObject({ format: "sav", rows: 150, variables: 5 });
    expect(inspected.metadata.tables).toEqual([
      {
        name: "data",
        rows: 150,
        columns: [
          "Sepal.Length:REAL",
          "Sepal.Width:REAL",
          "Petal.Length:REAL",
          "Petal.Width:REAL",
          "Species:REAL",
        ],
      },
      {
        name: "variables",
        rows: 5,
        columns: ["name:TEXT", "label:TEXT", "format:TEXT", "type:TEXT", "value_labels:TEXT"],
      },
      {
        name: "value_labels",
        rows: 3,
        columns: ["label_set:TEXT", "value:ANY", "label:TEXT"],
      },
    ]);

    const species: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await extractor.read(context, { target: "data", filter: "virginica", cursor, maxBytes: 600 });
      species.push(...page.content.split("\n").slice(2).map((line) => line.split(" | ").at(-1)!.replace(/ \|$/, "")));
      cursor = page.nextCursor;
    } while (cursor);
    expect(species).toHaveLength(50);
    expect(new Set(species)).toEqual(new Set(["virginica (3)"]));
  });

  it("supports read-only SQL filtering, aggregation, value_labels JOINs, and pagination", async () => {
    const context = createContext("iris.sav");
    const joined = await extractor.query!(context, {
      sql: `
        SELECT vl.label AS species, COUNT(*) AS n, ROUND(AVG(d."Sepal.Length"), 2) AS avg_len
        FROM data d
        JOIN variables v ON v.name = 'Species'
        JOIN value_labels vl ON vl.label_set = v.value_labels AND vl.value = d."Species"
        GROUP BY vl.label
        ORDER BY d."Species"
      `,
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(joined.content).toContain("| setosa | 50 | 5.01 |");
    expect(joined.content).toContain("| versicolor | 50 | 5.94 |");
    expect(joined.content).toContain("| virginica | 50 | 6.59 |");

    // Cursor pagination walks all rows without repeats.
    const rows: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await extractor.query!(context, {
        sql: 'SELECT "Sepal.Length", "Species" FROM data WHERE "Species" = 1 ORDER BY "Sepal.Length" DESC LIMIT 10',
        cursor,
        maxBytes: 120,
      });
      rows.push(...page.content.split("\n").slice(2));
      cursor = page.nextCursor;
    } while (cursor);
    expect(rows).toHaveLength(10);
  });

  it("formats temporal variables as sortable ISO text and maps tagged missing values to SQL NULL", async () => {
    const datesCtx = createContext("stata13_dates.dta");
    const dateRes = await extractor.query!(datesCtx, {
      sql: "SELECT * FROM data LIMIT 1",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(dateRes.content).toContain("2006-11-21 00:00:00");
    expect(dateRes.content).toContain("2006-11-21");

    const missingCtx = createContext("tagged-na-double.dta");
    const missingAgg = await extractor.query!(missingCtx, {
      sql: "SELECT COUNT(*) AS total, COUNT(x) AS non_missing FROM data",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(missingAgg.content).toContain("| 8 | 5 |");

    const labelRes = await extractor.query!(missingCtx, {
      target: "value-labels",
      sql: "SELECT value, label FROM value_labels ORDER BY value",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(labelRes.content).toContain("| .a | apple |");
    expect(labelRes.content).toContain("| .z | .zebra |");
  });

  it("supports target scoping, session query reuse, and wide SAS datasets", async () => {
    const ctx = createContext("iris.sav");
    const scopedVars = await extractor.query!(ctx, {
      target: "variables",
      sql: "SELECT name FROM variables WHERE type = 'numeric' ORDER BY name",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(scopedVars.content).toContain("| Species |");
    await expect(
      extractor.query!(ctx, { target: "variables", sql: "SELECT * FROM data", maxBytes: DEFAULT_READ_MAX_BYTES }),
    ).rejects.toMatchObject({ code: "invalid-argument" } satisfies Partial<AgentError>);

    await expect(
      extractor.query!(ctx, { target: "unknown-target", sql: "SELECT 1", maxBytes: DEFAULT_READ_MAX_BYTES }),
    ).rejects.toMatchObject({ code: "target-not-found" } satisfies Partial<AgentError>);

    // Session reuses materialized full SQLite DB across multiple queries.
    const session = await extractor.openSession!(ctx);
    try {
      const q1 = await session.query!({ sql: "SELECT COUNT(*) AS c FROM data", maxBytes: DEFAULT_READ_MAX_BYTES }, ctx.signal);
      const q2 = await session.query!({ sql: 'SELECT MAX("Petal.Width") AS m FROM data', maxBytes: DEFAULT_READ_MAX_BYTES }, ctx.signal);
      expect(q1.content).toContain("| 150 |");
      expect(q2.content).toContain("| 2.5 |");
    } finally {
      await session.dispose();
    }

    // Wide dataset (392 columns) loads and queries cleanly.
    const wideCtx = createContext("many_columns.sas7bdat");
    const wideRes = await extractor.query!(wideCtx, {
      sql: "SELECT COUNT(*) AS n FROM data",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(wideRes.content).toContain("| n |");
  });

  it("deduplicates case-insensitive column names and enforces SQL column/cell limits", () => {
    const makeVar = (name: string): StatVariable => ({
      name,
      label: "",
      format: "",
      labels: "",
      string: false,
      storage: 8,
      display: 0,
      measure: 0,
      missing: [],
    });
    expect(deriveDataColumnNames([makeVar("id"), makeVar("ID"), makeVar("Id_2"), makeVar("")])).toEqual([
      "id",
      "ID_2",
      "Id_2_2",
      "col_4",
    ]);

    const baseMeta = {
      rows: 1,
      variables: 0,
      created: 0,
      modified: 0,
      version: 0,
      compression: 0,
      table: "",
      label: "",
      encoding: "UTF-8",
    };
    const tooWideSchema: StatSchema = {
      meta: { ...baseMeta, rows: 1, variables: MAX_SQL_COLUMNS + 1 },
      variables: Array.from({ length: MAX_SQL_COLUMNS + 1 }, (_, i) => makeVar(`v${i}`)),
      labels: [],
      notes: [],
    };
    expect(() =>
      createStatSqliteDb(
        { format: "sav", schema: tooWideSchema, rows: () => [] },
        "data",
        new AbortController().signal,
      ),
    ).toThrowError(expect.objectContaining({ code: "resource-limit" }));

    const tooManyCellsSchema: StatSchema = {
      meta: { ...baseMeta, rows: Math.floor(MAX_SQL_CELLS / 10) + 1, variables: 10 },
      variables: Array.from({ length: 10 }, (_, i) => makeVar(`v${i}`)),
      labels: [],
      notes: [],
    };
    expect(() =>
      createStatSqliteDb(
        { format: "sav", schema: tooManyCellsSchema, rows: () => [] },
        "data",
        new AbortController().signal,
      ),
    ).toThrowError(expect.objectContaining({ code: "resource-limit" }));
  });
});

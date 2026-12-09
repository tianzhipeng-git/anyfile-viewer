// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";
import { DEFAULT_READ_MAX_BYTES } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");

function contextFor(name: string) {
  const filePath = resolve(EXAMPLES, name);
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes], name),
    vendor: createNodeVendorAssets(),
    signal: new AbortController().signal,
  };
}

const query = (name: string, sql: string) => extractor.query!(contextFor(name), { sql, maxBytes: DEFAULT_READ_MAX_BYTES });

describe("duckdb ./extract", () => {
  it("passes extractor compliance on real DuckDB, CSV and Arrow samples", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "analytics.ddb",
        filePath: resolve(EXAMPLES, "analytics.ddb"),
        invalidBytes: new TextEncoder().encode("not a duckdb database file"),
        sampleQuery: "SELECT name, department FROM people ORDER BY id",
        writeQuery: "INSERT INTO people VALUES (9, 'x', 'y', true)",
        targetId: "table:people",
        unsupportedFilterTargetId: "schema",
        filter: "research",
        smallMaxBytes: 120,
      },
      {
        name: "people.csv",
        filePath: resolve(EXAMPLES, "people.csv"),
        sampleQuery: "SELECT * FROM data WHERE active",
        filter: "ada",
        smallMaxBytes: 120,
      },
      {
        name: "events.arrow",
        filePath: resolve(EXAMPLES, "events.arrow"),
        invalidBytes: new TextEncoder().encode("not an arrow ipc stream"),
        sampleQuery: "SELECT event_type, count(*) AS n FROM data GROUP BY ALL ORDER BY 1",
        smallMaxBytes: 120,
      },
    ]);
  }, 60_000);

  it("lists database tables and renders values as DuckDB text", async () => {
    const inspected = await extractor.inspect(contextFor("analytics.ddb"));
    expect(inspected.targets.map(({ id }) => id)).toEqual(["schema", "table:metrics", "table:people"]);
    expect(inspected.targets.find(({ id }) => id === "table:people")?.size).toBe(3);

    const people = await extractor.read(contextFor("people.csv"), { maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(people.content).toContain("| 1 | Ada Lovelace | Research | true | 1843-01-01 |");

    const grouped = await query("analytics.ddb", "SELECT department, count(*) AS n FROM people GROUP BY ALL ORDER BY 1");
    expect(grouped.content).toContain("| Engineering | 1 |");
    expect((await query("people.csv", "DESCRIBE data")).content).toContain("BIGINT");
  });

  it("keeps the engine sandboxed and read-only", async () => {
    for (const sql of [
      "SELECT * FROM read_csv('/etc/hostname')",
      "SELECT * FROM glob('*')",
      "SELECT 1 /* ; */ ; COPY people TO 'out.csv'",
      "SELECT $$x$$; SET enable_external_access = true",
      "FROM people; DETACH source",
      "INSTALL httpfs",
    ]) {
      await expect(query("analytics.ddb", sql), sql).rejects.toMatchObject({ code: "unsupported-capability" });
    }
    await expect(query("analytics.ddb", "SELEC 1")).rejects.toMatchObject({ code: "unsupported-capability" });
    await expect(query("analytics.ddb", "SELECT * FROM missing_table")).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("reports formats that need an extension DuckDB cannot fetch offline", async () => {
    await expect(extractor.inspect(contextFor("people.parquet"))).rejects.toMatchObject({ code: "runtime-unavailable" });
  });

  it("supports query() cursor pagination, EXPLAIN, and column names like load", async () => {
    const first = await extractor.query!(contextFor("analytics.ddb"), {
      sql: "SELECT id, name, department FROM people ORDER BY id",
      maxBytes: 110,
    });
    expect(first.truncated).toBe(true);
    expect(first.nextCursor).toBeTruthy();

    const second = await extractor.query!(contextFor("analytics.ddb"), {
      sql: "SELECT id, name, department FROM people ORDER BY id",
      cursor: first.nextCursor,
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(second.truncated).toBe(false);
    expect(`${first.content}\n${second.content}`).toContain("Ada Lovelace");
    expect(`${first.content}\n${second.content}`).toContain("Grace Hopper");

    const explained = await query("analytics.ddb", "EXPLAIN SELECT * FROM people");
    expect(explained.content).toContain("explain_key");
    await expect(query("analytics.ddb", "EXPLAIN INSERT INTO people VALUES (9, 'x', 'y', true)")).rejects.toMatchObject({
      code: "unsupported-capability",
    });

    const loadCol = await query("analytics.ddb", "SELECT load FROM (SELECT 42 AS load) t");
    expect(loadCol.content).toContain("| 42 |");
    await expect(query("analytics.ddb", "LOAD parquet")).rejects.toMatchObject({ code: "unsupported-capability" });
    await expect(query("analytics.ddb", "WITH x AS (DELETE FROM people) SELECT * FROM x")).rejects.toMatchObject({
      code: "unsupported-capability",
    });
  });

  it("dispatches file types by magic bytes even without matching extensions", async () => {
    const ddbBytes = new Uint8Array(readFileSync(resolve(EXAMPLES, "analytics.ddb")));
    const ddbInspected = await extractor.inspect({
      source: createBufferBinarySource(ddbBytes, "renamed.bin"),
      file: new File([ddbBytes], "renamed.bin"),
      vendor: createNodeVendorAssets(),
      signal: new AbortController().signal,
    });
    expect(ddbInspected.metadata).toMatchObject({ format: "database" });

    const parquetBytes = new Uint8Array(readFileSync(resolve(EXAMPLES, "people.parquet")));
    await expect(extractor.inspect({
      source: createBufferBinarySource(parquetBytes, "renamed.bin"),
      file: new File([parquetBytes], "renamed.bin"),
      vendor: createNodeVendorAssets(),
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: "runtime-unavailable" });

    const csvBytes = new Uint8Array(readFileSync(resolve(EXAMPLES, "people.csv")));
    const csvInspected = await extractor.inspect({
      source: createBufferBinarySource(csvBytes, "renamed.dat"),
      file: new File([csvBytes], "renamed.dat"),
      vendor: createNodeVendorAssets(),
      signal: new AbortController().signal,
    });
    expect(csvInspected.metadata).toMatchObject({ format: "csv" });
  });

  it("range-reads DuckDB databases via readSync without copying the whole file into registerFileBuffer", async () => {
    const filePath = resolve(EXAMPLES, "analytics.ddb");
    const bytes = new Uint8Array(readFileSync(filePath));
    const inner = createBufferBinarySource(bytes, "analytics.ddb", filePath);
    let maxAsyncRead = 0;
    let syncReadCalls = 0;
    const trackedSource = {
      name: inner.name,
      size: inner.size,
      filePath: inner.filePath,
      async read(offset: number, length: number, signal?: AbortSignal) {
        maxAsyncRead = Math.max(maxAsyncRead, length);
        return inner.read(offset, length, signal);
      },
      readSync(offset: number, target: Uint8Array) {
        syncReadCalls += 1;
        return inner.readSync(offset, target);
      },
    };
    const inspected = await extractor.inspect({
      source: trackedSource,
      file: new File([bytes], "analytics.ddb"),
      vendor: createNodeVendorAssets(),
      signal: new AbortController().signal,
    });
    expect(inspected.targets.map(({ id }) => id)).toEqual(["schema", "table:metrics", "table:people"]);
    expect(maxAsyncRead).toBeLessThanOrEqual(4096);
    expect(syncReadCalls).toBeGreaterThan(0);
  });
});

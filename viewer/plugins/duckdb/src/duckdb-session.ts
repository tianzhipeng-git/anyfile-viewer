import * as duckdb from "@duckdb/duckdb-wasm/dist/duckdb-browser.mjs";
import type { AsyncDuckDBConnection } from "@duckdb/duckdb-wasm";
import { RecordBatchReader, Table } from "apache-arrow";

import { formatValue } from "./format-value";
import { createDuckDBRuntime } from "./duckdb-runtime";
import { findDataFileFormat, type DataFileKind } from "./formats";
import { assertReadOnlySql } from "./sql-guard";
import type { DataPage, DataSession, DataSet } from "./types";

const WRAPPABLE_FIRST_WORDS = new Set(["SELECT", "WITH", "FROM", "VALUES"]);

const SOURCE_NAME = "source";
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
const R2_EXTENSIONS_REPO = "https://assets.anyfile.top/vendor/duckdb/1.32.0/extensions";

function localExtensionsRepo(): string | undefined {
  const origin = globalThis.location?.origin;
  return origin && origin !== "null" ? `${origin}/vendor/duckdb/1.32.0/extensions` : undefined;
}

/** Tries loading parquet/json from R2 or same-origin vendor extensions before falling back to DuckDB's default repo. */
async function tryLoadVendorExtension(connection: AsyncDuckDBConnection, name: "parquet" | "json"): Promise<void> {
  const repos = [R2_EXTENSIONS_REPO, localExtensionsRepo()].filter((value): value is string => Boolean(value));
  for (const repo of repos) {
    try {
      await connection.query(`SET custom_extension_repository = '${repo}'`);
      await connection.query(`LOAD ${name}`);
      return;
    } catch {
      // Fall through to next repository or DuckDB's default autoload.
    }
  }
  await connection.query("SET custom_extension_repository = ''").catch(() => undefined);
}

type QuerySource = DataSet & { readonly sql: string; readonly displaySql: string };

function quoteIdentifier(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}

function fileSource(kind: DataFileKind, path: string): QuerySource {
  switch (kind) {
    case "csv":
      return { id: "source", label: "CSV 数据", sql: `read_csv_auto('${path}', header=true)`, displaySql: "data" };
    case "tsv":
      return { id: "source", label: "TSV 数据", sql: `read_csv_auto('${path}', header=true, delim='\\t')`, displaySql: "data" };
    case "json":
      return { id: "source", label: "JSON 数据", sql: `read_json_auto('${path}')`, displaySql: "data" };
    case "parquet":
      return { id: "source", label: "Parquet 数据", sql: `read_parquet('${path}')`, displaySql: "data" };
    default:
      throw new Error("Unsupported data file extension");
  }
}

async function importArrow(
  connection: AsyncDuckDBConnection,
  file: File,
  signal: AbortSignal,
): Promise<QuerySource> {
  const reader = await RecordBatchReader.from(file.stream());
  const cancel = () => void reader.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  let created = false;
  try {
    for await (const batch of reader) {
      if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
      await connection.insertArrowTable(new Table(batch), {
        name: "data",
        create: !created,
      });
      created = true;
    }
    if (!created) {
      await connection.insertArrowTable(new Table(reader.schema, []), {
        name: "data",
        create: true,
      });
    }
    return { id: "data", label: "Arrow IPC 数据", sql: '"main"."data"', displaySql: "data" };
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

function tableSources(table: Awaited<ReturnType<AsyncDuckDBConnection["query"]>>): QuerySource[] {
  const catalogs = table.getChildAt(0);
  const schemas = table.getChildAt(1);
  const names = table.getChildAt(2);
  if (!catalogs || !schemas || !names) return [];
  return Array.from({ length: table.numRows }, (_, index) => {
    const catalog = String(catalogs.get(index));
    const schema = String(schemas.get(index));
    const name = String(names.get(index));
    return {
      id: `${catalog}.${schema}.${name}`,
      label: schema === "main" ? name : `${schema}.${name}`,
      sql: `${quoteIdentifier(catalog)}.${quoteIdentifier(schema)}.${quoteIdentifier(name)}`,
      displaySql: schema === "main" ? quoteIdentifier(name) : `${quoteIdentifier(schema)}.${quoteIdentifier(name)}`,
    };
  });
}

function formatArrowPage(
  result: Awaited<ReturnType<AsyncDuckDBConnection["query"]>>,
  startRow: number,
  limit: number,
): DataPage {
  const endRow = Math.min(result.numRows, startRow + limit);
  const rowCount = Math.max(0, endRow - startRow);
  const vectors = result.schema.fields.map((_, index) => result.getChildAt(index));
  return {
    columns: result.schema.fields.map((field) => ({ name: field.name, type: String(field.type) })),
    rows: Array.from({ length: rowCount }, (_, row) =>
      vectors.map((vector) => formatValue(vector?.get(startRow + row))),
    ),
    hasMore: result.numRows > startRow + limit,
  };
}

async function openDatabaseSources(connection: AsyncDuckDBConnection) {
  const tables = await connection.query(`
    SELECT table_catalog, table_schema, table_name
    FROM information_schema.tables
    WHERE table_schema NOT IN ('information_schema', 'pg_catalog')
    ORDER BY table_schema, table_name
  `);
  return tableSources(tables);
}

export async function createDuckDBSession(file: File, signal: AbortSignal): Promise<DataSession> {
  if (file.size > MAX_FILE_BYTES) throw new RangeError("Data file exceeds the 2 GiB limit");
  if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");

  const match = findDataFileFormat(file.name);
  if (!match) throw new Error("Unsupported data file extension");
  const database = await createDuckDBRuntime(signal);
  let connection: AsyncDuckDBConnection | undefined;
  let disposed = false;
  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", abort);
    await connection?.close().catch(() => undefined);
    await database.terminate().catch(() => undefined);
  };
  const abort = () => void dispose();
  signal.addEventListener("abort", abort, { once: true });

  try {
    if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
    const registeredName = `${SOURCE_NAME}${match.extension}`;
    await database.registerFileHandle(
      registeredName,
      file,
      duckdb.DuckDBDataProtocol.BROWSER_FILEREADER,
      true,
    );
    if (match.format.kind === "database") {
      await database.open({
        path: registeredName,
        accessMode: duckdb.DuckDBAccessMode.READ_ONLY,
        useDirectIO: true,
      });
    }
    connection = await database.connect();
    let sources: QuerySource[];
    if (match.format.kind === "database") {
      sources = await openDatabaseSources(connection);
    } else if (match.format.kind === "arrow") {
      sources = [await importArrow(connection, file, signal)];
    } else {
      if (match.format.kind === "parquet" || match.format.kind === "json") {
        await tryLoadVendorExtension(connection, match.format.kind);
      }
      const source = fileSource(match.format.kind, registeredName);
      await connection.query(`CREATE OR REPLACE VIEW "data" AS SELECT * FROM ${source.sql}`);
      sources = [source];
    }
    if (sources.length === 0) throw new Error("The DuckDB database contains no tables");
    await connection.query("SET autoinstall_known_extensions = false").catch(() => undefined);
    await connection.query("SET autoload_known_extensions = false").catch(() => undefined);

    return {
      dataSets: sources.map(({ id, label }) => ({ id, label })),
      defaultQuery(dataSetId, limit) {
        const source = sources.find(({ id }) => id === dataSetId) ?? sources[0];
        return `SELECT * FROM ${source.displaySql} LIMIT ${limit};`;
      },
      async query(dataSetId, offset, limit) {
        if (disposed || signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
        const source = sources.find(({ id }) => id === dataSetId);
        if (!source) throw new Error("Unknown data set");
        const result = await connection!.query(
          `SELECT * FROM ${source.sql} LIMIT ${limit + 1} OFFSET ${offset}`,
        );
        return formatArrowPage(result, 0, limit);
      },
      async executeSql(rawSql, offset, limit) {
        if (disposed || signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
        const { sql, firstWord } = assertReadOnlySql(rawSql);
        if (WRAPPABLE_FIRST_WORDS.has(firstWord)) {
          const result = await connection!.query(
            `SELECT * FROM (${sql}) AS __anyfile_q LIMIT ${limit + 1} OFFSET ${offset}`,
          );
          return formatArrowPage(result, 0, limit);
        }
        const result = await connection!.query(sql);
        return formatArrowPage(result, offset, limit);
      },
      dispose,
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}

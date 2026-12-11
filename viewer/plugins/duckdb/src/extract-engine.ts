import { fileURLToPath } from "node:url";
import * as duckdb from "@duckdb/duckdb-wasm/blocking";
import { AgentError, abortError, isViewerAbortError, type ExtractContext } from "@anyfile/viewer-protocol";

import { createReadOnlySourceRuntime, type ReadOnlySourceRuntime } from "./extract-runtime";
import { findDataFileFormat, type DataFileKind } from "./formats";

export const PLUGIN_ID = "duckdb-data";
/** Vendor path of the same DuckDB-Wasm build the Web viewer serves from `/vendor/`. */
const VENDOR_DIR = "duckdb/1.32.0/";
/** DuckDB core version embedded in `@duckdb/duckdb-wasm@1.32.0` (platform `wasm_eh` in Node). */
const VENDOR_EXTENSIONS_DIR = `${VENDOR_DIR}extensions/v1.4.3/wasm_eh/`;
/** Range-read limit via custom read-only `NODE_FS` runtime (matches Web viewer's 2 GiB cap). */
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
/** Arrow IPC insertion requires a contiguous buffer. */
const MAX_ARROW_BYTES = 128 * 1024 * 1024;
const HEADER_PROBE_BYTES = 4096;
const DUCKDB_MAGIC = "DUCK";
const PARQUET_MAGIC = "PAR1";
const ARROW_FILE_MAGIC = "ARROW1";

type Database = Awaited<ReturnType<typeof duckdb.createDuckDB>>;
export type Connection = ReturnType<Database["connect"]>;

export type SourceTable = {
  /** Target id. */
  readonly id: string;
  readonly title: string;
  readonly kind: "table" | "view";
  /** Fully quoted SQL reference. */
  readonly sql: string;
  readonly ddl: string;
};

export type Session = {
  readonly kind: DataFileKind;
  readonly connection: Connection;
  readonly tables: readonly SourceTable[];
};

let runtime: Promise<{ db: Database; io: ReadOnlySourceRuntime }> | undefined;
let queue: Promise<unknown> = Promise.resolve();

function loadRuntime(context: ExtractContext): Promise<{ db: Database; io: ReadOnlySourceRuntime }> {
  runtime ??= (async () => {
    // Node always supports Wasm exceptions, so the EH build is the only one ever selected.
    const eh = fileURLToPath(await context.vendor.url(`${VENDOR_DIR}duckdb-eh.wasm`));
    const io = createReadOnlySourceRuntime();
    const db = await duckdb.createDuckDB(
      { mvp: { mainModule: eh, mainWorker: "" }, eh: { mainModule: eh, mainWorker: "" } },
      new duckdb.VoidLogger(),
      io.runtime,
    );
    await db.instantiate();
    return { db, io };
  })().catch((error: unknown) => {
    runtime = undefined;
    throw new AgentError("runtime-unavailable", `DuckDB runtime failed to load: ${message(error)}`, {
      pluginId: PLUGIN_ID,
      cause: error,
    });
  });
  return runtime;
}

export const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
export const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`;
const quoteString = (value: string) => `'${value.replaceAll("'", "''")}'`;

/** Maps a DuckDB error to a standard code; missing extensions cannot be fetched offline. */
export function engineError(error: unknown, fallback: "invalid-file" | "invalid-argument"): never {
  if (error instanceof AgentError || isViewerAbortError(error)) throw error;
  const text = message(error);
  const code = /extension/i.test(text)
    ? "runtime-unavailable"
    : /read-only mode|Permission Error|disabled by configuration|configuration has been locked/i.test(text)
      ? "unsupported-capability"
      : fallback;
  const firstLine = text.split("\n")[0];
  const detail = code === "runtime-unavailable" ? `DuckDB extension is not available offline. ${firstLine}` : firstLine;
  throw new AgentError(code, detail, { pluginId: PLUGIN_ID, cause: error });
}

function textRows(connection: Connection, sql: string): string[][] {
  return connection.query(sql).toArray().map((row) => Object.values(row.toJSON()).map((value) => String(value ?? "")));
}

async function loadSource(
  db: Database,
  io: ReadOnlySourceRuntime,
  connection: Connection,
  kind: DataFileKind,
  context: ExtractContext,
): Promise<void> {
  if (kind === "arrow") {
    if (context.source.size > MAX_ARROW_BYTES) {
      throw new AgentError("resource-limit", "Arrow IPC file exceeds the 128 MiB extraction limit.", { pluginId: PLUGIN_ID });
    }
    const bytes = await context.source.read(0, context.source.size, context.signal);
    if (context.signal.aborted) throw abortError();
    connection.insertArrowFromIPCStream(bytes, { name: "data", create: true });
    // Unparseable IPC bytes insert nothing instead of throwing.
    connection.query("SELECT 1 FROM data LIMIT 0");
    return;
  }
  const file = `source${kind === "database" ? ".duckdb" : `.${kind}`}`;
  io.bindSource(file, context.source);
  db.registerFileHandle(file, file, duckdb.DuckDBDataProtocol.NODE_FS, true);
  if (kind === "database") {
    connection.query(`ATTACH ${quoteString(file)} AS source (READ_ONLY)`);
    connection.query("USE source");
    return;
  }
  const reader = {
    csv: `read_csv_auto(${quoteString(file)}, header=true)`,
    tsv: `read_csv_auto(${quoteString(file)}, header=true, delim='\\t')`,
    json: `read_json_auto(${quoteString(file)})`,
    parquet: `read_parquet(${quoteString(file)})`,
  }[kind];
  // Single-file formats are loaded via range-read into an in-memory table so the query phase can lock external access.
  connection.query(`CREATE TABLE data AS SELECT * FROM ${reader}`);
  db.dropFile(file);
  io.clearSource();
}

function listTables(connection: Connection, kind: DataFileKind, title: string): SourceTable[] {
  if (kind !== "database") {
    return [{ id: "table:data", title, kind: "table", sql: "data", ddl: "" }];
  }
  return textRows(
    connection,
    `SELECT schema_name, table_name, 'table', sql FROM duckdb_tables() WHERE database_name = 'source'
     UNION ALL
     SELECT schema_name, view_name, 'view', sql FROM duckdb_views() WHERE database_name = 'source' AND NOT internal
     ORDER BY 1, 2`,
  ).map(([schema, name, type, ddl]) => {
    const label = schema === "main" ? name : `${schema}.${name}`;
    return {
      id: `table:${label}`,
      title: label,
      kind: type as "table" | "view",
      sql: `${quoteIdent(schema)}.${quoteIdent(name)}`,
      ddl,
    };
  });
}

function asciiSlice(bytes: Uint8Array, start: number, end: number): string {
  return bytes.byteLength >= end ? new TextDecoder("ascii").decode(bytes.subarray(start, end)) : "";
}

function detectKind(fileName: string, bytes: Uint8Array): DataFileKind {
  if (asciiSlice(bytes, 0, 4) === PARQUET_MAGIC) return "parquet";
  if (asciiSlice(bytes, 8, 12) === DUCKDB_MAGIC) return "database";
  if (asciiSlice(bytes, 0, 6) === ARROW_FILE_MAGIC) return "arrow";

  const match = findDataFileFormat(fileName);
  if (match) {
    if (match.format.kind === "database") {
      throw new AgentError("invalid-file", "File does not carry the DuckDB magic header.", { pluginId: PLUGIN_ID });
    }
    return match.format.kind;
  }

  // Extensionless / unknown-extension fallback via magic bytes or UTF-8 text sniffing.
  if (bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xff && bytes[2] === 0xff && bytes[3] === 0xff) {
    return "arrow";
  }
  const probeLen = Math.min(bytes.byteLength, 4096);
  for (let index = 0; index < probeLen; index += 1) {
    if (bytes[index] === 0) {
      throw new AgentError("invalid-file", "Unsupported DuckDB data file format.", { pluginId: PLUGIN_ID });
    }
  }
  let offset = 0;
  while (offset < probeLen && (bytes[offset] === 0x20 || bytes[offset] === 0x09 || bytes[offset] === 0x0a || bytes[offset] === 0x0d)) {
    offset += 1;
  }
  if (offset < probeLen && (bytes[offset] === 0x7b || bytes[offset] === 0x5b)) return "json";
  return "csv";
}

async function tryLoadVendorExtension(
  connection: Connection,
  context: ExtractContext,
  name: "parquet" | "json",
): Promise<void> {
  const fileName = `${name}.duckdb_extension.wasm`;
  let extBytes: Uint8Array;
  try {
    extBytes = await context.vendor.bytes(`${VENDOR_EXTENSIONS_DIR}${fileName}`);
  } catch {
    return;
  }
  // DuckDB-Wasm's Node loader spawns a worker that calls fetch() and writes to ~/.duckdb when
  // XMLHttpRequest is absent (and hangs on non-URLs). A scoped synchronous XHR shim feeds the
  // verified vendor bytes straight into DuckDB's in-memory Emscripten FS with no network or disk I/O.
  const targetUrl = `anyfile-vendor://${fileName}`;
  const globalObj = globalThis as { XMLHttpRequest?: unknown };
  const prevXhr = globalObj.XMLHttpRequest;
  globalObj.XMLHttpRequest = class {
    status = 404;
    response: ArrayBuffer = new ArrayBuffer(0);
    responseType = "";
    private url = "";
    open(_method: string, url: string) {
      this.url = String(url);
    }
    send() {
      if (this.url === targetUrl) {
        this.status = 200;
        this.response = new Uint8Array(extBytes).buffer;
      } else {
        this.status = 404;
      }
    }
  };
  try {
    connection.query(`LOAD ${quoteString(targetUrl)}`);
  } finally {
    if (prevXhr === undefined) {
      delete globalObj.XMLHttpRequest;
    } else {
      globalObj.XMLHttpRequest = prevXhr;
    }
  }
}

async function openSession(db: Database, io: ReadOnlySourceRuntime, context: ExtractContext): Promise<Session> {
  if (context.source.size > MAX_FILE_BYTES) {
    throw new AgentError("resource-limit", "File exceeds the 2 GiB DuckDB extraction limit.", { pluginId: PLUGIN_ID });
  }
  const header = await context.source.read(0, Math.min(HEADER_PROBE_BYTES, context.source.size), context.signal);
  if (context.signal.aborted) throw abortError();
  const kind = detectKind(context.source.name, header);

  io.clearSource();
  db.reset();
  db.dropFiles();
  const connection = db.connect();
  try {
    // Never auto-install extensions (network + writes to ~/.duckdb) or spill to disk.
    for (const statement of ["autoinstall_known_extensions=false", "autoload_known_extensions=false", "temp_directory=''"]) {
      connection.query(`SET ${statement}`);
    }
    try {
      if (kind === "parquet" || kind === "json") {
        await tryLoadVendorExtension(connection, context, kind);
      }
      await loadSource(db, io, connection, kind, context);
    } catch (error) {
      engineError(error, "invalid-file");
    }
    // Lock the sandbox: no file/network access and no way to re-enable it from SQL.
    connection.query("SET enable_external_access=false");
    connection.query("SET lock_configuration=true");
    return { kind, connection, tables: listTables(connection, kind, context.source.name) };
  } catch (error) {
    connection.close();
    io.clearSource();
    throw error;
  }
}

/** Runs `work` against a fresh, read-only, sandboxed DuckDB session; calls are serialized per worker. */
export function withSession<T>(context: ExtractContext, work: (session: Session) => T | Promise<T>): Promise<T> {
  const run = async () => {
    if (context.signal.aborted) throw abortError();
    const { db, io } = await loadRuntime(context);
    if (context.signal.aborted) throw abortError();
    const session = await openSession(db, io, context);
    try {
      return await work(session);
    } catch (error) {
      engineError(error, "invalid-file");
    } finally {
      try { session.connection.close(); } catch { /* ignore */ }
      try { db.reset(); } catch { /* ignore */ }
      try { db.dropFiles(); } catch { /* ignore */ }
      io.clearSource();
    }
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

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

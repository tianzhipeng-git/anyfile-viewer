import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const version = "1.32.0";
const extensionCoreVersion = "v1.4.3";
const extensionPlatform = "wasm_eh";
const source = join(root, "viewer/plugins/duckdb/node_modules/@duckdb/duckdb-wasm");
const target = join(root, "public/vendor/duckdb", version);
const extensionRelDir = join("extensions", extensionCoreVersion, extensionPlatform);
const extensionTarget = join(target, extensionRelDir);

const EXTENSIONS = [
  {
    file: "parquet.duckdb_extension.wasm",
    bytes: 3_045_039,
    sha256: "22765c8f7dc741cda2b571a66ac7bb355295d7d69a6c37e5315b265672984f55",
  },
  {
    file: "json.duckdb_extension.wasm",
    bytes: 820_646,
    sha256: "b997276c8e15cc3ebdeda340d73d15dc1c4f4755ad281280451cb0a2f79302e9",
  },
];

const info = JSON.parse(await readFile(join(source, "package.json"), "utf8"));
if (info.version !== version) {
  throw new Error(`Unexpected @duckdb/duckdb-wasm version: expected ${version}, got ${info.version}`);
}

await mkdir(target, { recursive: true });
for (const file of [
  "duckdb-mvp.wasm",
  "duckdb-browser-mvp.worker.js",
  "duckdb-eh.wasm",
  "duckdb-browser-eh.worker.js",
]) {
  await cp(join(source, "dist", file), join(target, file));
}

function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function matchesExpected(buffer, expected) {
  return buffer.byteLength === expected.bytes && sha256Hex(buffer) === expected.sha256;
}

async function readIfVerified(filePath, expected) {
  try {
    const content = await readFile(filePath);
    return matchesExpected(content, expected) ? content : null;
  } catch {
    return null;
  }
}

async function fetchExtension(expected) {
  const urls = [
    `https://assets.anyfile.top/vendor/duckdb/${version}/extensions/${extensionCoreVersion}/${extensionPlatform}/${expected.file}`,
    `https://extensions.duckdb.org/${extensionCoreVersion}/${extensionPlatform}/${expected.file}`,
  ];
  const errors = [];
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!response.ok) {
        errors.push(`${url} -> HTTP ${response.status}`);
        continue;
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!matchesExpected(bytes, expected)) {
        errors.push(
          `${url} -> integrity mismatch (${bytes.byteLength} bytes, sha256=${sha256Hex(bytes)})`,
        );
        continue;
      }
      return bytes;
    } catch (error) {
      errors.push(`${url} -> ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`Failed to fetch DuckDB extension ${expected.file}: ${errors.join("; ")}`);
}

const agentCacheRoot = process.env.ANYFILE_CACHE_DIR
  ? join(process.env.ANYFILE_CACHE_DIR, "vendor")
  : join(homedir(), ".cache/anyfile/vendor");

await mkdir(extensionTarget, { recursive: true });
for (const ext of EXTENSIONS) {
  const dest = join(extensionTarget, ext.file);
  if (await readIfVerified(dest, ext)) continue;

  const cached = await readIfVerified(
    join(agentCacheRoot, "duckdb", version, extensionRelDir, ext.file),
    ext,
  );
  const bytes = cached ?? (await fetchExtension(ext));
  const tmp = `${dest}.${process.pid}.tmp`;
  await writeFile(tmp, bytes);
  await rename(tmp, dest);
}

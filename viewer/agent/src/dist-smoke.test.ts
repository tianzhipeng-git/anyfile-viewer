// @vitest-environment node
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const AGENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(AGENT_ROOT, "../..");
const DIST_CLI = resolve(AGENT_ROOT, "dist/cli.mjs");

const SAMPLES: readonly { readonly label: string; readonly path: string; readonly pluginId: string }[] = [
  { label: "epub", path: resolve(REPO_ROOT, "viewer/plugins/epub/examples/epub3.epub"), pluginId: "epub-reader" },
  { label: "stat-data", path: resolve(REPO_ROOT, "viewer/plugins/stat-data/examples/iris.sav"), pluginId: "statistical-data" },
  { label: "general-raster", path: resolve(REPO_ROOT, "viewer/plugins/general-raster/examples/sample-geotiff.tiff"), pluginId: "general-raster" },
  { label: "plist", path: resolve(REPO_ROOT, "viewer/plugins/plist/examples/app-config.binary.plist"), pluginId: "apple-plist" },
  { label: "sqlite", path: resolve(REPO_ROOT, "viewer/plugins/sqlite/examples/sample.sqlite"), pluginId: "sqlite-database" },
  { label: "pst", path: resolve(REPO_ROOT, "viewer/plugins/pst/examples/dist-list.pst"), pluginId: "outlook-pst" },
  { label: "duckdb", path: resolve(REPO_ROOT, "viewer/plugins/duckdb/examples/analytics.ddb"), pluginId: "duckdb-data" },
  { label: "modern-raster (jxl)", path: resolve(REPO_ROOT, "viewer/plugins/modern-raster/examples/sample-lossy.jxl"), pluginId: "modern-raster" },
  { label: "modern-raster (heic)", path: resolve(REPO_ROOT, "viewer/plugins/modern-raster/examples/sample.heic"), pluginId: "modern-raster" },
  { label: "pdf", path: resolve(REPO_ROOT, "viewer/plugins/pdf/examples/demo.pdf"), pluginId: "pdfjs-pdf" },
  { label: "ifc", path: resolve(REPO_ROOT, "viewer/plugins/ifc/examples/room.ifc"), pluginId: "ifc" },
  { label: "excel", path: resolve(REPO_ROOT, "viewer/plugins/excel/examples/demo.xlsx"), pluginId: "excel-workbook" },
  { label: "dev-wasm", path: resolve(REPO_ROOT, "viewer/plugins/dev-wasm/examples/sample.wasm"), pluginId: "dev-wasm-viewer" },
];

describe.runIf(existsSync(DIST_CLI))("@anyfile/agent dist/cli.mjs offline smoke test", { timeout: 60_000 }, () => {
  for (const sample of SAMPLES) {
    it(`inspects ${sample.label} offline via bundled dist/cli.mjs`, async () => {
      const { stdout } = await execFileAsync(process.execPath, [DIST_CLI, "inspect", sample.path], {
        cwd: REPO_ROOT,
        env: { ...process.env, ANYFILE_VENDOR_UPSTREAM_URL: "" },
        timeout: 20_000,
      });
      const info = JSON.parse(stdout) as { pluginId?: string; capabilities?: string[] };
      expect(info.pluginId).toBe(sample.pluginId);
      expect(Array.isArray(info.capabilities)).toBe(true);
    });
  }
});

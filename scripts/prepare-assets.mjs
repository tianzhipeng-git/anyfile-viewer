import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const PARALLEL_SCRIPTS = [
  "prepare-pdfjs-assets.mjs",
  "prepare-heif-assets.mjs",
  "prepare-jxl-assets.mjs",
  "prepare-stet-assets.mjs",
  "prepare-ogv-assets.mjs",
  "prepare-laz-assets.mjs",
  "prepare-occt-assets.mjs",
  "prepare-ebook-assets.mjs",
  "prepare-license-assets.mjs",
  "prepare-ffmpeg-assets.mjs",
  "prepare-mpp-assets.mjs",
  "prepare-mspub-assets.mjs",
  "prepare-cdr-assets.mjs",
  "prepare-visio-assets.mjs",
  "prepare-ifc-assets.mjs",
  "prepare-readstat-assets.mjs",
  "prepare-h5wasm-assets.mjs",
  "prepare-duckdb-assets.mjs",
  "prepare-sqljs-assets.mjs",
  "prepare-three-decoders-assets.mjs",
];
// Both scripts write public/source/application.tar.gz via prepareGplApplicationSource().
const GPL_SOURCE_SCRIPTS = ["prepare-dwg-assets.mjs", "prepare-djvu-assets.mjs"];

function runScript(script, args = []) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [join(scriptsDir, script), ...args], (error, stdout, stderr) => {
      if (stdout) process.stdout.write(stdout);
      if (stderr) process.stderr.write(stderr);
      if (error) reject(new Error(`${script} failed (${error.code ?? error.message})`));
      else resolve();
    });
  });
}

async function runSequentially(scripts) {
  for (const script of scripts) await runScript(script);
}

await Promise.all([...PARALLEL_SCRIPTS.map((script) => runScript(script)), runSequentially(GPL_SOURCE_SCRIPTS)]);
await runScript("vendor-manifest.mjs", ["generate"]);

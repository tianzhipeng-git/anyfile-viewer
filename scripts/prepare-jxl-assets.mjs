import { cp, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const version = "0.12.6";
const source = join(root, "viewer/plugins/modern-raster/node_modules/jxl-oxide-wasm");
const target = join(root, "public/vendor/jxl-oxide-wasm", version);

const info = JSON.parse(await readFile(join(source, "package.json"), "utf8"));
if (info.version !== version) {
  throw new Error(`Unexpected jxl-oxide-wasm version: expected ${version}, got ${info.version}`);
}

await mkdir(target, { recursive: true });
await cp(join(source, "jxl_oxide_wasm_bg.wasm"), join(target, "jxl_oxide_wasm_bg.wasm"));

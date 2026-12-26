import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const version = "0.185.1";
const source = join(root, "viewer/plugins/mesh-3d/node_modules/three");
const target = join(root, "public/vendor/three", version);

const info = JSON.parse(await readFile(join(source, "package.json"), "utf8"));
if (info.version !== version) {
  throw new Error(`Unexpected three version: expected ${version}, got ${info.version}`);
}

const dracoSrc = join(source, "examples/jsm/libs/draco/gltf");
const basisSrc = join(source, "examples/jsm/libs/basis");
const dracoDst = join(target, "draco");
const basisDst = join(target, "basis");

await mkdir(dracoDst, { recursive: true });
await mkdir(basisDst, { recursive: true });

await cp(join(dracoSrc, "draco_decoder.wasm"), join(dracoDst, "draco_decoder.wasm"));
await cp(join(basisSrc, "basis_transcoder.wasm"), join(basisDst, "basis_transcoder.wasm"));

// Emscripten UMD wrappers eagerly call require("fs")/require("path") and reference __dirname
// under Node, and assign module.exports in UMD footers (which throws under Vitest ESM runners).
// Shadowing these bindings keeps the ESM wrapper browser-, Worker-, Vitest-, and Node-compatible.
const ESM_PREAMBLE = [
  'const __dirname = "";',
  "const require = () => ({});",
  "const module = undefined;",
  "const exports = undefined;",
  "const define = undefined;",
  "",
].join("\n");

const dracoWrapper = await readFile(join(dracoSrc, "draco_wasm_wrapper.js"), "utf8");
await writeFile(
  join(dracoDst, "draco_wasm_wrapper.mjs"),
  `${ESM_PREAMBLE}${dracoWrapper}\nexport default DracoDecoderModule;\n`,
  "utf8",
);

const basisWrapper = await readFile(join(basisSrc, "basis_transcoder.js"), "utf8");
await writeFile(
  join(basisDst, "basis_transcoder.mjs"),
  `${ESM_PREAMBLE}${basisWrapper}\nexport default BASIS;\n`,
  "utf8",
);

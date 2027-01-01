// Fast structural guard (no build). Run: pnpm check:repo
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { extractManifestId, loadGlobalPluginPolicy, readPluginPolicyFile } from "./plugin-policies.mjs";
import { buildFormatMatrixMarkdown } from "./generate-format-matrix.mjs";
import { buildGeneratedPluginWiringFiles } from "./generate-plugin-wiring.mjs";

const MAX_LINES = 600;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const LINE_CHECKED = /\.(ts|tsx|mts|mjs|cjs|js|css|md|py|sh|c|cc|cpp|h|go)$/;
const UNCHECKED_PATHS = /^(third_party|licenses|\.agents|public)\/|\/(examples|fixtures|validation)\//;
// Fallback viewer plugins that intentionally record `fallback` instead of `reportPreview`.
const PLUGINS_WITHOUT_PREVIEW_REPORT = new Set(["hex"]);
const SAMPLE_DIRECTORIES = ["examples", "fixtures"];
const NON_SAMPLE = /^(readme|license|notice|sources?)(\.|$)|\.(md|json|txt|py|mjs|ts)$/i;
const PROBE_BROWSER_GLOBALS = /\b(VideoDecoder|AudioDecoder|AudioContext|Worker|window|document|navigator|DOMParser|createImageBitmap|OffscreenCanvas|HTMLElement)\b/;
// Heavy runtimes must not be reachable from a probe entry; they belong in the deferred viewer chunk.
const PROBE_HEAVY_RUNTIME = /^(?:@zip\.js\/zip\.js|@anyfile\/viewer-zip(?:$|\/(?:bounded|zip-source))|three|mediabunny|xlsx|@e965\/xlsx|pdfjs-dist|apache-arrow|@duckdb\/duckdb-wasm|web-ifc|sql\.js|h5wasm|ace-builds|geotiff|ag-psd|docx-preview|openskp|jxl-oxide-wasm|webp-wasm|ogv)(?:\/|$)/;
const INLINE_WASM_URL = /new\s+URL\s*\([^)]*\.wasm["'`][^)]*import\.meta\.url/;
const BUNDLER_IGNORE_COMMENT = /webpackIgnore|turbopackIgnore|@vite-ignore/;
const RAW_DOM_PARSER = /\bnew\s+DOMParser\s*\(/;

function stripCommentsAndStrings(source) {
  return source.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\$]|\$(?!\{))*`/g,
    (match) => (match.startsWith("/") ? "" : '""'),
  );
}

const errors = [];
const fail = (message) => errors.push(message);
const read = (path) => readFileSync(path, "utf8");
const readJson = (path) => JSON.parse(read(path));

// Tracked files: line and size limits.
const tracked = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
  .split("\0").filter((path) => path && existsSync(path));
for (const path of tracked) {
  if (path.startsWith("third_party/") || path.startsWith(".agents/")) continue;
  const { size } = statSync(path);
  if (size > MAX_FILE_BYTES) {
    fail(`${path} is ${(size / 1048576).toFixed(1)} MiB; tracked files must stay under 2 MiB (use a smaller sample or third_party/)`);
  }
  if (LINE_CHECKED.test(path) && !UNCHECKED_PATHS.test(path)) {
    const lines = read(path).replace(/\n$/, "").split("\n").length;
    if (lines > MAX_LINES) fail(`${path} has ${lines} lines; the limit is ${MAX_LINES}, split it`);
  }
}

// Relative Markdown links must resolve. SOURCE.md files ship beside vendored artifacts and link there.
const trackedSet = new Set(tracked);
for (const path of tracked) {
  if (!path.endsWith(".md") || path.endsWith("SOURCE.md") || path.startsWith("third_party/") || path.startsWith(".agents/")) continue;
  for (const [, target] of read(path).replace(/```[\s\S]*?```/g, "").matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^([a-z]+:|#|\/)/i.test(target)) continue;
    const resolved = normalize(join(dirname(path), decodeURIComponent(target.split("#")[0])));
    if (!existsSync(resolved) && !trackedSet.has(resolved)) fail(`${path}: broken link ${target}`);
  }
}

// ROADMAP.md items: "- [ ] 低|中|高 | requirement | optional note".
for (const [index, line] of read("ROADMAP.md").split("\n").entries()) {
  if (/^- \[/.test(line) && !/^- \[[ x!]\] (低|中|高) \| \S/.test(line)) fail(`ROADMAP.md:${index + 1}: item must look like "- [ ] 中 | requirement | note"`);
}

// Plugin wiring.
try { loadGlobalPluginPolicy("."); } catch (error) { fail(error.message); }
const rootDependencies = readJson("package.json").dependencies;
const registryDependencies = readJson("viewer/registry/package.json").dependencies ?? {};
const browserRegistrations = read("src/lib/viewer-registrations.ts");
const registryDir = "viewer/registry/src";
const registrySource = existsSync(registryDir)
  ? walk(registryDir).filter((path) => path.endsWith(".ts") && !path.endsWith(".test.ts")).map(read).join("\n")
  : "";
if (!existsSync(registryDir) || !browserRegistrations.includes("@anyfile/viewer-registry")) {
  fail("shared routing registry missing: move manifest+probe registrations to @anyfile/viewer-registry and import it from src/lib/viewer-registrations.ts");
}
const contentManifests = read("src/content/manifests.ts");
const pluginDirectories = readdirSync("viewer/plugins").filter((name) => statSync(join("viewer/plugins", name)).isDirectory());
const pluginPackages = new Map(pluginDirectories.map((name) => [readJson(join("viewer/plugins", name, "package.json")).name, name]));
const seenManifestIds = new Map();

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

// Every file reachable from a probe entry through relative imports, with any heavy package it imports.
function probeHeavyImports(entryPath) {
  const seen = new Set();
  const found = [];
  const pending = [entryPath];
  while (pending.length > 0) {
    const path = pending.pop();
    if (seen.has(path)) continue;
    seen.add(path);
    for (const [, specifier] of read(path).matchAll(/(?:from|import\s*\()\s*["']([^"']+)["']/g)) {
      if (specifier.startsWith(".")) {
        const base = join(dirname(path), specifier);
        const resolved = [`${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find((candidate) => existsSync(candidate));
        if (resolved) pending.push(resolved);
      } else if (PROBE_HEAVY_RUNTIME.test(specifier)) {
        found.push([path, specifier]);
      }
    }
  }
  return found;
}

for (const name of pluginDirectories) {
  const root = join("viewer/plugins", name);
  const pkg = readJson(join(root, "package.json"));
  const where = `viewer/plugins/${name}`;
  let pluginPolicy;
  try { pluginPolicy = readPluginPolicyFile(root); } catch (error) { fail(`${where}: ${error.message}`); }
  const manifestSource = read(join(root, "src/manifest.ts"));
  const manifestId = extractManifestId(manifestSource);
  if (!manifestId) fail(`${where}/src/manifest.ts: missing literal id`);
  else if (seenManifestIds.has(manifestId)) fail(`${where}: duplicate manifest id ${manifestId} (also in viewer/plugins/${seenManifestIds.get(manifestId)})`);
  else seenManifestIds.set(manifestId, name);
  if (pkg.exports?.["./manifest"] !== "./src/manifest.ts") fail(`${where}: package.json must export ./manifest from ./src/manifest.ts`);
  if (rootDependencies[pkg.name] !== "workspace:*") fail(`${where}: root package.json must depend on ${pkg.name}`);
  if (registryDependencies[pkg.name] !== "workspace:*") fail(`${where}: viewer/registry/package.json must depend on ${pkg.name}`);
  if (!browserRegistrations.includes(`"${pkg.name}"`)) fail(`${where}: no browser loader in src/lib/viewer-registrations.ts`);
  if (!registrySource.includes(`"${pkg.name}/manifest"`)) fail(`${where}: not registered in @anyfile/viewer-registry (viewer/registry/src/)`);
  if (pluginPolicy) {
    const expectedRegistryFile = pluginPolicy.domain === "fallback"
      ? "viewer/registry/src/index.ts"
      : `viewer/registry/src/groups/${pluginPolicy.domain}.ts`;
    if (!existsSync(expectedRegistryFile) || !read(expectedRegistryFile).includes(`"${pkg.name}/manifest"`)) {
      fail(`${where}: policy.json domain "${pluginPolicy.domain}" does not match registration in ${expectedRegistryFile}`);
    }
  }
  if (pkg.exports?.["./probe"] && !registrySource.includes(`"${pkg.name}/probe"`)) fail(`${where}: probe not registered in @anyfile/viewer-registry`);
  if (pkg.exports?.["./browser-probe"] && !registrySource.includes(`"${pkg.name}/browser-probe"`)) fail(`${where}: browser-probe not registered in @anyfile/viewer-registry`);
  if (!contentManifests.includes(`"${pkg.name}/manifest"`)) fail(`${where}: add it to src/content/manifests.ts (site pages)`);
  if (!existsSync(join(root, "README.md"))) fail(`${where}: missing README.md`);

  const sources = walk(join(root, "src"));
  if (!sources.some((path) => /\.test\.ts$/.test(path))) fail(`${where}: has no *.test.ts`);

  if (!PLUGINS_WITHOUT_PREVIEW_REPORT.has(name)) {
    const runtimeSources = sources.filter((path) => /\.[cm]?[jt]sx?$/.test(path) && !/\.test\.tsx?$/.test(path));
    const reportsPreview = runtimeSources.some((path) => /\b(reportPreview|createInspectorViewer)\b/.test(stripCommentsAndStrings(read(path))));
    if (!reportsPreview) {
      fail(`${where}: must report preview readiness via context.reportPreview or createInspectorViewer()`);
    }
  }

  if (pkg.exports?.["./extract"]) {
    if (pkg.exports["./extract"] !== "./src/extract.ts") {
      fail(`${where}: package.json must export ./extract from ./src/extract.ts`);
    }
    if (!existsSync(join(root, "src/extract.ts"))) {
      fail(`${where}: package.json exports ./extract but src/extract.ts is missing`);
    }
    const nodeExtractTests = sources.filter((path) => {
      if (!/\.test\.ts$/.test(path)) return false;
      const content = read(path);
      return /@vitest-environment\s+node\b/.test(content) && /examples\b/.test(content);
    });
    if (nodeExtractTests.length === 0) {
      fail(`${where}: exports ./extract and must include a // @vitest-environment node test using real examples/ fixtures`);
    }
  }

  const hasSamples = SAMPLE_DIRECTORIES.some((sub) => existsSync(join(root, sub))
    && walk(join(root, sub)).some((path) => !NON_SAMPLE.test(path.split("/").pop())));
  if (!hasSamples) fail(`${where}: add real sample files under examples/ (see docs/plugin-development.md)`);

  const manifestImports = [...read(join(root, "src/manifest.ts")).matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map((match) => match[1]);
  for (const specifier of manifestImports) {
    if (specifier !== "@anyfile/viewer-protocol" && !specifier.startsWith("./")) {
      fail(`${where}/src/manifest.ts: manifests may import only @anyfile/viewer-protocol and local data, found ${specifier}`);
    }
  }

  const probePath = join(root, "src/probe.ts");
  if (existsSync(probePath)) {
    const probeMatch = stripCommentsAndStrings(read(probePath)).match(PROBE_BROWSER_GLOBALS);
    if (probeMatch) {
      fail(`${probePath}: probes must not access browser-only global "${probeMatch[1]}"`);
    }
  }

  for (const probeEntry of ["probe.ts", "browser-probe.ts"]) {
    const probeEntryPath = join(root, "src", probeEntry);
    if (!existsSync(probeEntryPath)) continue;
    for (const [file, specifier] of probeHeavyImports(probeEntryPath)) {
      fail(`${file}: probe entry (${probeEntry}) statically imports heavy runtime "${specifier}"; load it from the deferred viewer entry`);
    }
  }

  for (const path of sources) {
    const source = read(path);
    const isTest = /\.test\.tsx?$/.test(path);
    for (const [, specifier] of source.matchAll(/(?:from|import\()\s*"(@anyfile\/[a-z0-9-]+)"/g)) {
      if (pluginPackages.has(specifier) && specifier !== pkg.name) {
        fail(`${path}: imports the full ${specifier} viewer; share code through a declared subpath export or a viewer/* package`);
      }
    }
    if (BUNDLER_IGNORE_COMMENT.test(source)) {
      fail(`${path}: do not write bundler ignore comments directly; use importRuntime() from @anyfile/runtime-assets`);
    }
    if (!isTest && INLINE_WASM_URL.test(source)) {
      fail(`${path}: do not inline .wasm via new URL(..., import.meta.url); load from /vendor/<pkg>/<version>/`);
    }
    if (!isTest && RAW_DOM_PARSER.test(stripCommentsAndStrings(source))) {
      fail(`${path}: do not call new DOMParser() directly; use @anyfile/runtime-assets/xml`);
    }
  }
}

// Shared viewer/* packages (except @anyfile/runtime-assets) follow the same runtime/XML boundaries.
for (const entry of readdirSync("viewer", { withFileTypes: true })) {
  if (!entry.isDirectory() || entry.name === "plugins" || entry.name === "runtime-assets") continue;
  const sharedSrc = join("viewer", entry.name, "src");
  if (!existsSync(sharedSrc)) continue;
  for (const path of walk(sharedSrc)) {
    if (!/\.[cm]?[jt]sx?$/.test(path)) continue;
    const source = read(path);
    const isTest = /\.test\.tsx?$/.test(path);
    if (BUNDLER_IGNORE_COMMENT.test(source)) {
      fail(`${path}: do not write bundler ignore comments directly; use importRuntime() from @anyfile/runtime-assets`);
    }
    if (!isTest && INLINE_WASM_URL.test(source)) {
      fail(`${path}: do not inline .wasm via new URL(..., import.meta.url); load from /vendor/<pkg>/<version>/`);
    }
    if (!isTest && RAW_DOM_PARSER.test(stripCommentsAndStrings(source))) {
      fail(`${path}: do not call new DOMParser() directly; use @anyfile/runtime-assets/xml`);
    }
  }
}

// Dual-host isolation: src/ must never import agent, plugin ./extract, or Node-only runtime/XML helpers; viewer/agent/ must never import src/ or next.
for (const path of walk("src")) {
  if (!/\.[cm]?[jt]sx?$/.test(path)) continue;
  const source = read(path);
  if (/(?:from|import\()\s*["'](?:@anyfile\/agent|@anyfile\/[^"']+\/extract|[^"']*viewer\/agent|@anyfile\/runtime-assets\/node|[^"']*xml\.node\b)/.test(source)) {
    fail(`${path}: Web host (src/) must not import @anyfile/agent, plugin ./extract, or Node-only runtime helpers`);
  }
}
if (existsSync("viewer/agent/src")) {
  for (const path of walk("viewer/agent/src")) {
    if (!/\.[cm]?[jt]sx?$/.test(path)) continue;
    const source = read(path);
    if (/(?:from|import\()\s*["'](?:next(?:\/|$)|@\/|(?:\.\.\/)+src\/)/.test(source)) {
      fail(`${path}: Agent host (viewer/agent/) must not import Next.js or Web host (src/)`);
    }
  }
}

const pluginDirSet = new Set(pluginDirectories);
for (const path of tracked) {
  if (!path.startsWith("docs/") || !path.endsWith(".md")) continue;
  const fileName = path.slice(path.lastIndexOf("/") + 1);
  if (/202\d-\d\d/.test(fileName)) {
    fail(`${path}: dated doc filenames are not allowed under docs/; keep living docs undated`);
  }
  if (dirname(path) === "docs") {
    const stem = fileName.slice(0, -3);
    if (pluginDirSet.has(stem)) {
      fail(`${path}: plugin documentation belongs in viewer/plugins/${stem}/README.md, not docs/${fileName}`);
    }
  }
}

// Upstream credits and license asset versions must match installed npm packages.
const sharedPackageFiles = readdirSync("viewer", { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== "plugins" && existsSync(join("viewer", entry.name, "package.json")))
  .map((entry) => join("viewer", entry.name, "package.json"));
const npmVersions = new Map();
for (const path of ["package.json", ...sharedPackageFiles, ...pluginDirectories.map((name) => join("viewer/plugins", name, "package.json"))]) {
  const pkg = readJson(path);
  const isViewerPkg = path.startsWith("viewer/");
  for (const [name, spec] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
    const version = spec.startsWith("npm:") ? spec.slice(spec.lastIndexOf("@") + 1) : spec;
    if (isViewerPkg && /^[\^~]/.test(version)) {
      fail(`${path}: dependency "${name}" uses range "${spec}"; pin an exact version`);
    }
    if (name.startsWith("@anyfile/") || name.startsWith("@types/")) continue;
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) continue;
    npmVersions.set(name, (npmVersions.get(name) ?? new Set()).add(version));
  }
}
for (const [name, versions] of npmVersions) {
  if (versions.size > 1) fail(`npm dependency ${name} is declared with conflicting versions: ${[...versions].join(" / ")}`);
}
const upstreamKey = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
for (const [, args] of read("src/content/plugins.ts").matchAll(/upstream\(((?:"[^"]*"\s*,?\s*)+)\)/g)) {
  const [name, version, , , , , noticeUrl] = [...args.matchAll(/"([^"]*)"/g)].map((part) => part[1]);
  const parts = version.split("/").map((part) => part.trim());
  for (const [pkg, versions] of npmVersions) {
    const key = upstreamKey(pkg.slice(pkg.lastIndexOf("/") + 1));
    const target = upstreamKey(name);
    if ((key !== target && !key.includes(target) && !target.includes(key)) || [...versions].some((item) => parts.includes(item))) continue;
    fail(`src/content/plugins.ts: upstream "${name}" ${version} does not match installed ${pkg} ${[...versions].join(" / ")}`);
  }
  const licensePath = noticeUrl?.match(/^\/vendor\/licenses\/([^/]+)\/([^/]+)\//);
  if (licensePath && !parts.includes(licensePath[2])) fail(`src/content/plugins.ts: upstream "${name}" ${version} does not match its notice URL ${noticeUrl}`);
}
const licenseAssetPaths = [
  ...[...read("scripts/prepare-license-assets.mjs").matchAll(/licenses\/([^/"'\s]+)\/([^/"'\s]+)/g)].map((match) => [match[1], match[2]]),
  ...(existsSync("licenses")
    ? readdirSync("licenses", { withFileTypes: true }).filter((entry) => entry.isDirectory())
      .flatMap((entry) => readdirSync(join("licenses", entry.name)).map((version) => [entry.name, version]))
    : []),
];
for (const [pkg, version] of new Map(licenseAssetPaths.map((path) => [path.join("/"), path])).values()) {
  if (!npmVersions.get(pkg)?.has(version)) fail(`license assets: ${pkg} ${version} does not match installed ${pkg} ${[...(npmVersions.get(pkg) ?? [])].join(" / ") || "(missing)"}`);
}

if (!existsSync("docs/format-matrix.md") || read("docs/format-matrix.md") !== buildFormatMatrixMarkdown(".")) {
  fail("docs/format-matrix.md is out of date; run pnpm generate:plugins");
}

try {
  for (const { path, content } of buildGeneratedPluginWiringFiles(".")) {
    if (!existsSync(path) || read(path) !== content) {
      fail(`${path} is out of date; run pnpm generate:plugins`);
    }
  }
} catch (error) {
  fail(`plugin wiring generation failed: ${error.message}`);
}

if (errors.length > 0) {
  console.error(`check:repo found ${errors.length} problem(s):\n- ${errors.join("\n- ")}`);
  process.exit(1);
}
console.log(`check:repo ok (${tracked.length} files, ${pluginDirectories.length} plugins)`);

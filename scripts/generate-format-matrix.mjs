// Auto-generates docs/format-matrix.md from viewer/plugins/* manifests and ./extract exports.
// Run: pnpm generate:format-matrix
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outPath = join(repoRoot, "docs/format-matrix.md");

const MANIFEST_ID_RE = /\bid\s*:\s*["']([a-z0-9-]+)["']/;
const MANIFEST_EN_NAME_RE = /\bname\s*:\s*\{\s*en\s*:\s*["']([^"']+)["']/;
const WORKSPACE_RE = /\bworkspaceAccess\s*:\s*["'](none|optional|required)["']/;
const QUERY_RE = /\bquery\s*(?:\(|:)/;
const RENDER_IMAGE_RE = /\brenderImage\s*(?:\(|:)/;
const OPEN_ENTRY_RE = /\bopenEntry\s*(?:\(|:)/;

function extractExtensions(pluginRoot, manifestSource) {
  const sources = [manifestSource];
  const formatsPath = join(pluginRoot, "src/formats.ts");
  if (manifestSource.includes("./formats") && existsSync(formatsPath)) {
    sources.push(readFileSync(formatsPath, "utf8"));
  }
  const exts = new Set();
  for (const source of sources) {
    for (const [, block] of source.matchAll(/extensions\s*:\s*\[([^\]]*)\]/g)) {
      for (const [, value] of block.matchAll(/["']([^"']+)["']/g)) {
        if (value) exts.add(value);
      }
    }
  }
  return [...exts].sort();
}

export function buildFormatMatrixMarkdown(root = repoRoot) {
  const dirRoot = join(root, "viewer/plugins");
  const rows = [];
  const allExtensions = new Set();

  for (const dir of readdirSync(dirRoot).sort()) {
    const pluginRoot = join(dirRoot, dir);
    if (!statSync(pluginRoot).isDirectory()) continue;
    const pkgPath = join(pluginRoot, "package.json");
    const manifestPath = join(pluginRoot, "src/manifest.ts");
    if (!existsSync(pkgPath) || !existsSync(manifestPath)) continue;

    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    const manifestSource = readFileSync(manifestPath, "utf8");
    const pluginId = manifestSource.match(MANIFEST_ID_RE)?.[1];
    if (!pluginId) continue;

    const name = manifestSource.match(MANIFEST_EN_NAME_RE)?.[1] ?? pluginId;
    const workspaceAccess = manifestSource.match(WORKSPACE_RE)?.[1] ?? "none";
    const extensions = extractExtensions(pluginRoot, manifestSource);
    for (const ext of extensions) {
      if (ext !== "*") allExtensions.add(ext.toLowerCase());
    }

    const hasExtract = Boolean(pkg.exports?.["./extract"]);
    const extractPath = join(pluginRoot, "src/extract.ts");
    const extractSource = hasExtract && existsSync(extractPath) ? readFileSync(extractPath, "utf8") : "";
    const hasQuery = hasExtract && QUERY_RE.test(extractSource);
    const hasNodeRender = hasExtract && RENDER_IMAGE_RE.test(extractSource);
    const hasEntries = hasExtract && OPEN_ENTRY_RE.test(extractSource);
    const hasBrowserEntry = existsSync(join(pluginRoot, "src/index.ts"));

    const renderMode = hasNodeRender
      ? "Node PNG"
      : (hasBrowserEntry && pluginId !== "hex-viewer" ? "Chromium PNG" : "—");

    rows.push({
      dir,
      pluginId,
      name,
      extensions,
      workspaceAccess,
      hasExtract,
      hasQuery,
      renderMode,
      hasEntries,
    });
  }

  rows.sort((a, b) => a.pluginId.localeCompare(b.pluginId));

  const extractCount = rows.filter((r) => r.hasExtract).length;
  const queryCount = rows.filter((r) => r.hasQuery).length;
  const nodeRenderCount = rows.filter((r) => r.renderMode === "Node PNG").length;
  const chromiumRenderCount = rows.filter((r) => r.renderMode === "Chromium PNG").length;

  const formatExtList = (exts) => {
    if (exts.length === 0) return "—";
    if (exts.length <= 8) return exts.map((e) => `\`${e}\``).join(", ");
    return `${exts.slice(0, 8).map((e) => `\`${e}\``).join(", ")} (+${exts.length - 8})`;
  };

  const lines = [
    "# Supported Formats & Web/Agent Capability Matrix",
    "",
    "Auto-generated from `viewer/plugins/*` manifests and `./extract` exports (`pnpm generate:format-matrix`).",
    "Browse the searchable online directory at [`/en/formats`](https://www.anyfile.top/en/formats) / [`/zh-CN/formats`](https://www.anyfile.top/zh-CN/formats).",
    "",
    "## Summary",
    "",
    `| Metric | Count |`,
    `| --- | ---: |`,
    `| Registered viewer plugins | ${rows.length} |`,
    `| Unique declared extensions | ${allExtensions.size} |`,
    `| Agent structured extraction (\`inspect\` / \`read\`) | ${extractCount} |`,
    `| Agent read-only SQL (\`query\`) | ${queryCount} |`,
    `| Agent fast Node PNG render (\`renderImage\`) | ${nodeRenderCount} |`,
    `| Agent headless Chromium render (\`render\`) | ${chromiumRenderCount} |`,
    "",
    "## Plugin Capability Matrix",
    "",
    "| Plugin ID | Directory | Extensions | Web | Agent `read` | Agent `query` | Agent `render` | Entries | Workspace |",
    "| --- | --- | --- | :---: | :---: | :---: | --- | :---: | --- |",
    ...rows.map((r) => `| \`${r.pluginId}\` | [\`${r.dir}\`](../viewer/plugins/${r.dir}/README.md) | ${formatExtList(r.extensions)} | Yes | ${r.hasExtract ? "Yes" : "—"} | ${r.hasQuery ? "Yes" : "—"} | ${r.renderMode} | ${r.hasEntries ? "Yes" : "—"} | ${r.workspaceAccess} |`),
    "",
  ];

  return lines.join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const markdown = buildFormatMatrixMarkdown(repoRoot);
  writeFileSync(outPath, markdown, "utf8");
  console.log(`Generated ${outPath}`);
}

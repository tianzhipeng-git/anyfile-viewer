import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  getCategory,
  getFormat,
  publishedCategories,
  publishedFormats,
  publishedPlugins,
  viewerManifests,
} from "@/content";
import type { PublishedLocale } from "@/i18n/config";

export type AgentRenderMode = "node" | "chromium" | "none";

export type PluginCapabilities = {
  readonly pluginId: string;
  readonly dir: string;
  readonly web: true;
  readonly agentExtract: boolean;
  readonly agentQuery: boolean;
  readonly agentRender: AgentRenderMode;
  readonly agentEntries: boolean;
};

export type FormatMatrixPlugin = {
  readonly id: string;
  readonly name: string;
  readonly published: boolean;
};

export type FormatMatrixRow = {
  readonly extension: string;
  readonly aliases: readonly string[];
  readonly name: string;
  readonly description: string;
  readonly categoryId: string;
  readonly categoryName: string;
  readonly typicalLevel: 1 | 2 | 3 | 4 | 5;
  readonly plugins: readonly FormatMatrixPlugin[];
  readonly web: boolean;
  readonly agentExtract: boolean;
  readonly agentQuery: boolean;
  readonly agentRender: AgentRenderMode;
  readonly agentEntries: boolean;
  readonly hasFormatPage: boolean;
};

export type FormatMatrixCategory = {
  readonly slug: string;
  readonly name: string;
  readonly count: number;
};

export type FormatMatrixSummary = {
  readonly totalFormats: number;
  readonly totalExtensions: number;
  readonly totalPlugins: number;
  readonly agentExtractPlugins: number;
  readonly agentExtractFormats: number;
  readonly agentQueryFormats: number;
  readonly agentNodeRenderFormats: number;
  readonly agentChromiumRenderFormats: number;
};

export type FormatMatrixData = {
  readonly summary: FormatMatrixSummary;
  readonly categories: readonly FormatMatrixCategory[];
  readonly rows: readonly FormatMatrixRow[];
};

const MANIFEST_ID_RE = /\bid\s*:\s*["']([a-z0-9-]+)["']/;
const QUERY_EXPORT_RE = /\bquery\s*(?:\(|:)/;
const RENDER_IMAGE_RE = /\brenderImage\s*(?:\(|:)/;
const OPEN_ENTRY_RE = /\bopenEntry\s*(?:\(|:)/;

let cachedCapabilities: ReadonlyMap<string, PluginCapabilities> | null = null;
let cachedRoot: string | null = null;

function resolvePluginsRoot(repoRoot: string): string {
  return join(repoRoot, "viewer/plugins");
}

export function getPluginCapabilitiesMap(repoRoot = process.cwd()): ReadonlyMap<string, PluginCapabilities> {
  if (cachedCapabilities && cachedRoot === repoRoot) return cachedCapabilities;

  const map = new Map<string, PluginCapabilities>();
  const pluginsRoot = resolvePluginsRoot(repoRoot);
  if (!existsSync(pluginsRoot)) return map;

  for (const dir of readdirSync(pluginsRoot).sort()) {
    const pluginRoot = join(pluginsRoot, dir);
    if (!statSync(pluginRoot).isDirectory()) continue;

    const pkgPath = join(pluginRoot, "package.json");
    const manifestPath = join(pluginRoot, "src/manifest.ts");
    if (!existsSync(pkgPath) || !existsSync(manifestPath)) continue;

    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { exports?: Record<string, string> };
    const manifestSource = readFileSync(manifestPath, "utf8");
    const pluginId = manifestSource.match(MANIFEST_ID_RE)?.[1];
    if (!pluginId) continue;

    const hasExtract = Boolean(pkg.exports?.["./extract"]);
    const extractPath = join(pluginRoot, "src/extract.ts");
    const extractSource = hasExtract && existsSync(extractPath) ? readFileSync(extractPath, "utf8") : "";

    const hasQuery = hasExtract && QUERY_EXPORT_RE.test(extractSource);
    const hasNodeRender = hasExtract && RENDER_IMAGE_RE.test(extractSource);
    const hasEntries = hasExtract && OPEN_ENTRY_RE.test(extractSource);
    const hasBrowserEntry = existsSync(join(pluginRoot, "src/index.ts"));

    const agentRender: AgentRenderMode = hasNodeRender
      ? "node"
      : (hasBrowserEntry && pluginId !== "hex-viewer" ? "chromium" : "none");

    map.set(pluginId, {
      pluginId,
      dir,
      web: true,
      agentExtract: hasExtract,
      agentQuery: hasQuery,
      agentRender,
      agentEntries: hasEntries,
    });
  }

  cachedCapabilities = map;
  cachedRoot = repoRoot;
  return map;
}

function mergeRenderMode(modes: readonly AgentRenderMode[]): AgentRenderMode {
  if (modes.includes("node")) return "node";
  if (modes.includes("chromium")) return "chromium";
  return "none";
}

export function getFormatMatrix(locale: PublishedLocale, repoRoot = process.cwd()): FormatMatrixData {
  const capabilityMap = getPluginCapabilitiesMap(repoRoot);
  const publishedPluginSet = new Set(publishedPlugins.map(({ pluginId }) => pluginId));
  const manifestById = new Map(viewerManifests.map((manifest) => [manifest.id, manifest]));
  const categoryNameBySlug = new Map(
    publishedCategories.map(({ slug }) => [slug, getCategory(slug, locale)!.name]),
  );

  const coveredExtensions = new Set<string>();
  const rows: FormatMatrixRow[] = [];

  for (const item of publishedFormats) {
    const format = getFormat(item.extension, locale)!;
    const aliases = format.aliases ?? [];
    coveredExtensions.add(format.extension);
    for (const alias of aliases) coveredExtensions.add(alias);

    const plugins: FormatMatrixPlugin[] = format.pluginIds.map((id) => {
      const manifest = manifestById.get(id);
      return {
        id,
        name: manifest ? (manifest.name[locale] ?? manifest.name.en) : id,
        published: publishedPluginSet.has(id),
      };
    });

    const caps = format.pluginIds
      .map((id) => capabilityMap.get(id))
      .filter((entry): entry is PluginCapabilities => entry !== undefined);

    rows.push({
      extension: format.extension,
      aliases,
      name: format.name,
      description: format.description,
      categoryId: format.categoryId,
      categoryName: categoryNameBySlug.get(format.categoryId) ?? format.categoryId,
      typicalLevel: format.capability.typicalLevel,
      plugins,
      web: true,
      agentExtract: caps.some((entry) => entry.agentExtract),
      agentQuery: caps.some((entry) => entry.agentQuery),
      agentRender: mergeRenderMode(caps.map((entry) => entry.agentRender)),
      agentEntries: caps.some((entry) => entry.agentEntries),
      hasFormatPage: true,
    });
  }

  // Include remaining extensions declared by code/text viewer so users & agents can search any supported extension.
  const codeManifest = manifestById.get("ace-code-text");
  const codeCaps = capabilityMap.get("ace-code-text");
  if (codeManifest && codeCaps) {
    const devCategoryId = "developer-artifacts";
    const devCategoryName = categoryNameBySlug.get(devCategoryId) ?? devCategoryId;
    const codePlugin: FormatMatrixPlugin = {
      id: codeManifest.id,
      name: codeManifest.name[locale] ?? codeManifest.name.en,
      published: publishedPluginSet.has(codeManifest.id),
    };
    const codeDescription = locale === "zh-CN"
      ? "在浏览器本地高亮查看源码与纯文本文件，无需上传。"
      : "Syntax-highlighted source code and plain-text viewing locally in your browser.";

    for (const format of codeManifest.formats) {
      for (const rawExt of format.extensions) {
        const ext = rawExt.replace(/^\./, "").toLowerCase();
        if (!ext || ext === "*" || coveredExtensions.has(ext)) continue;
        coveredExtensions.add(ext);
        rows.push({
          extension: ext,
          aliases: [],
          name: locale === "zh-CN" ? `${ext.toUpperCase()} 代码/文本` : `${ext.toUpperCase()} code / text`,
          description: codeDescription,
          categoryId: devCategoryId,
          categoryName: devCategoryName,
          typicalLevel: 4,
          plugins: [codePlugin],
          web: true,
          agentExtract: codeCaps.agentExtract,
          agentQuery: codeCaps.agentQuery,
          agentRender: codeCaps.agentRender,
          agentEntries: codeCaps.agentEntries,
          hasFormatPage: false,
        });
      }
    }
  }

  rows.sort((a, b) => a.extension.localeCompare(b.extension));

  const categoryCounts = new Map<string, number>();
  for (const row of rows) {
    categoryCounts.set(row.categoryId, (categoryCounts.get(row.categoryId) ?? 0) + 1);
  }

  const categories: FormatMatrixCategory[] = publishedCategories.map(({ slug }) => ({
    slug,
    name: categoryNameBySlug.get(slug) ?? slug,
    count: categoryCounts.get(slug) ?? 0,
  }));

  const summary: FormatMatrixSummary = {
    totalFormats: rows.length,
    totalExtensions: coveredExtensions.size,
    totalPlugins: capabilityMap.size,
    agentExtractPlugins: [...capabilityMap.values()].filter((entry) => entry.agentExtract).length,
    agentExtractFormats: rows.filter((row) => row.agentExtract).length,
    agentQueryFormats: rows.filter((row) => row.agentQuery).length,
    agentNodeRenderFormats: rows.filter((row) => row.agentRender === "node").length,
    agentChromiumRenderFormats: rows.filter((row) => row.agentRender === "chromium").length,
  };

  return { summary, categories, rows };
}

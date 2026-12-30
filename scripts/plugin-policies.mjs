import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const BUDGET_KEYS = [
  "manifestGzipKiB",
  "probeGzipKiB",
  "viewerGzipKiB",
  "singleRuntimeAssetGzipMiB",
  "coldStartRuntimeGzipMiB",
];
const PLUGIN_POLICY_KEYS = new Set(["domain", "fileKind", "pwa", "runtimeSets"]);

export const PLUGIN_DOMAINS = [
  "publications",
  "media",
  "images",
  "documents",
  "developer",
  "cad-3d",
  "fallback",
];
const PLUGIN_DOMAIN_SET = new Set(PLUGIN_DOMAINS);

export const FILE_TYPE_KIND_ORDER = [
  "font",
  "spreadsheet",
  "image",
  "video",
  "presentation",
  "document",
  "design",
  "code",
  "developer",
  "database",
  "audio",
  "model",
  "archive",
  "binary",
];
const FILE_TYPE_KIND_SET = new Set(FILE_TYPE_KIND_ORDER);

export const PWA_GROUPS = [
  { id: "documents", name: "Documents and office files" },
  { id: "spreadsheets-data", name: "Spreadsheets and data files" },
  { id: "ebooks-comics", name: "Ebooks and comics" },
  { id: "images-design-fonts", name: "Images, design files and fonts" },
  { id: "camera-raw-360", name: "Camera RAW and 360 media" },
  { id: "cad-bim-3d", name: "CAD, BIM and 3D models" },
  { id: "video-audio", name: "Video and audio" },
  { id: "archives", name: "Archives" },
  { id: "medical-scientific-text", name: "Medical, scientific, structured text and inspector files" },
];
const PWA_GROUP_SET = new Set(PWA_GROUPS.map((group) => group.id));

function validateExtensionList(value, label) {
  if (!Array.isArray(value) || value.length === 0 || value.some((item) => typeof item !== "string" || !item.startsWith("."))) {
    throw new Error(`${label} must be a non-empty array of dot-prefixed extensions`);
  }
}

function normalizeFileKind(raw, path) {
  if (raw === null) return [];
  const items = typeof raw === "string" ? [{ kind: raw }] : Array.isArray(raw) ? raw : [raw];
  if (items.length === 0) {
    throw new Error(`${path}: fileKind must be null, a kind string, an entry object, or a non-empty array`);
  }
  return items.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`${path}: fileKind[${index}] must be an object`);
    }
    if (!FILE_TYPE_KIND_SET.has(item.kind)) {
      throw new Error(`${path}: invalid fileKind "${item.kind}"`);
    }
    const entry = { kind: item.kind };
    if (item.only !== undefined) {
      validateExtensionList(item.only, `${path}: fileKind[${index}].only`);
      entry.only = item.only;
    }
    if (item.exclude !== undefined) {
      validateExtensionList(item.exclude, `${path}: fileKind[${index}].exclude`);
      entry.exclude = item.exclude;
    }
    for (const key of Object.keys(item)) {
      if (key !== "kind" && key !== "only" && key !== "exclude") {
        throw new Error(`${path}: unsupported fileKind key "${key}"`);
      }
    }
    return entry;
  });
}

function validatePwa(raw, path) {
  if (raw === false || raw === "shared") return raw;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`${path}: pwa must be false, "shared", or { group, accept }`);
  }
  for (const key of Object.keys(raw)) {
    if (key !== "group" && key !== "accept") {
      throw new Error(`${path}: unsupported pwa key "${key}"`);
    }
  }
  if (!PWA_GROUP_SET.has(raw.group)) {
    throw new Error(`${path}: invalid pwa.group "${raw.group}"`);
  }
  if (!raw.accept || typeof raw.accept !== "object" || Array.isArray(raw.accept)) {
    throw new Error(`${path}: pwa.accept must be a MIME-to-extensions object`);
  }
  const acceptEntries = Object.entries(raw.accept);
  if (acceptEntries.length === 0) {
    throw new Error(`${path}: pwa.accept must not be empty (use false or "shared" instead)`);
  }
  for (const [mime, exts] of acceptEntries) {
    if (!mime.includes("/")) throw new Error(`${path}: invalid pwa MIME type "${mime}"`);
    validateExtensionList(exts, `${path}: pwa.accept["${mime}"]`);
  }
  return { group: raw.group, accept: raw.accept };
}

/**
 * @typedef {{
 *   manifestGzipKiB: number;
 *   probeGzipKiB: number;
 *   viewerGzipKiB: number;
 *   singleRuntimeAssetGzipMiB: number;
 *   coldStartRuntimeGzipMiB: number;
 * }} PluginBudgets
 *
 * @typedef {{
 *   id: string;
 *   version: string;
 *   versionPackageJson?: string;
 *   assetPatterns: string[];
 *   coldStartGroups: { id: string; assetPatterns: string[] }[];
 *   sources: string[];
 *   implementationFiles?: string[];
 *   requiredMarkers?: string[];
 *   sameOriginException?: {
 *     reason: string;
 *     architectureDocument: string;
 *     measuredGzipBytes: number;
 *   };
 * }} RuntimeAssetSet
 *
 * @typedef {{
 *   id: string;
 *   directory: string;
 *   package: string;
 *   packageJson: { name: string; exports?: Record<string, string> };
 *   policyPath: string;
 *   runtimeSets: RuntimeAssetSet[];
 * }} LoadedPluginPolicy
 *
 * @typedef {{
 *   schemaVersion: 2;
 *   budgets: PluginBudgets;
 *   plugins: Record<string, LoadedPluginPolicy>;
 * }} PluginPolicyConfig
 */

/**
 * @param {string} projectRoot
 * @returns {{ schemaVersion: 2; budgets: PluginBudgets }}
 */
export function loadGlobalPluginPolicy(projectRoot) {
  const path = join(projectRoot, "viewer/plugin-policies.json");
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed?.schemaVersion !== 2) {
    throw new Error("viewer/plugin-policies.json must declare schemaVersion 2");
  }
  if ("plugins" in parsed) {
    throw new Error("viewer/plugin-policies.json must not contain plugins; move per-plugin policy to viewer/plugins/<dir>/policy.json");
  }
  const budgets = parsed.budgets;
  if (!budgets || typeof budgets !== "object") {
    throw new Error("viewer/plugin-policies.json is missing budgets");
  }
  for (const key of BUDGET_KEYS) {
    if (typeof budgets[key] !== "number" || !Number.isFinite(budgets[key]) || budgets[key] <= 0) {
      throw new Error(`viewer/plugin-policies.json has invalid budget ${key}`);
    }
  }
  return { schemaVersion: 2, budgets };
}

/**
 * @param {string} pluginRoot
 * @returns {{ runtimeSets: RuntimeAssetSet[] }}
 */
export function readPluginPolicyFile(pluginRoot) {
  const path = join(pluginRoot, "policy.json");
  if (!existsSync(path)) {
    throw new Error(`missing policy.json in ${pluginRoot}`);
  }
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${path} must be a JSON object`);
  }
  for (const key of Object.keys(parsed)) {
    if (!PLUGIN_POLICY_KEYS.has(key)) {
      throw new Error(`${path} contains unsupported key "${key}"`);
    }
  }
  if (!PLUGIN_DOMAIN_SET.has(parsed.domain)) {
    throw new Error(`${path} must declare a valid domain (${PLUGIN_DOMAINS.join(" | ")})`);
  }
  const fileKinds = normalizeFileKind(parsed.fileKind, path);
  const pwa = validatePwa(parsed.pwa, path);
  if (!Array.isArray(parsed.runtimeSets)) {
    throw new Error(`${path} must declare a runtimeSets array`);
  }
  return {
    domain: parsed.domain,
    fileKinds,
    pwa,
    runtimeSets: parsed.runtimeSets,
  };
}

/**
 * @param {string} manifestSource
 * @returns {string | undefined}
 */
export function extractManifestId(manifestSource) {
  return manifestSource.match(/\bid:\s*["']([^"']+)["']/)?.[1];
}

/**
 * @param {string} projectRoot
 * @returns {PluginPolicyConfig}
 */
export function loadPluginPolicies(projectRoot) {
  const globalPolicy = loadGlobalPluginPolicy(projectRoot);
  const pluginsRoot = join(projectRoot, "viewer/plugins");
  const directories = readdirSync(pluginsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  /** @type {Record<string, LoadedPluginPolicy>} */
  const plugins = {};
  for (const directory of directories) {
    const root = join(pluginsRoot, directory);
    const packageJson = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    const manifestSource = readFileSync(join(root, "src/manifest.ts"), "utf8");
    const id = extractManifestId(manifestSource);
    if (!id) throw new Error(`Viewer plugin ${directory} has no literal manifest id`);
    if (id in plugins) throw new Error(`Duplicate viewer plugin id ${id}`);
    const { domain, fileKinds, pwa, runtimeSets } = readPluginPolicyFile(root);
    plugins[id] = {
      id,
      directory,
      package: packageJson.name,
      packageJson,
      policyPath: `viewer/plugins/${directory}/policy.json`,
      domain,
      fileKinds,
      pwa,
      runtimeSets,
    };
  }

  return { ...globalPolicy, plugins };
}

/**
 * @param {string} projectRoot
 * @returns {string}
 */
export function readRegistrationSource(projectRoot) {
  const sources = [readFileSync(join(projectRoot, "src/lib/viewer-registrations.ts"), "utf8")];
  const registryRoot = join(projectRoot, "viewer/registry/src");
  if (existsSync(registryRoot)) {
    const collect = (directory) => {
      for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const fullPath = join(directory, entry.name);
        if (entry.isDirectory()) collect(fullPath);
        else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
          sources.push(readFileSync(fullPath, "utf8"));
        }
      }
    };
    collect(registryRoot);
  }
  return sources.join("\n");
}

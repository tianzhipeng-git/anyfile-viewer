import { viewerRegistryEntries } from "@anyfile/viewer-registry";
import {
  AgentError,
  localizeText,
  resolveViewerRegistrations,
  type AgentCapability,
  type StructuredExtractor,
  type WorkspaceReader,
} from "@anyfile/viewer-protocol";
import { extractorLoaders } from "./generated/extractors";
import type { RouteResult } from "./worker-types";

export interface RouteOptions {
  readonly excludePluginIds?: readonly string[];
  readonly requiredCapability?: "read" | "query";
}

/**
 * Exclude the browser-only hex catch-all from Agent routing so unrecognized files are reported as
 * unsupported instead of falling back to hex-viewer. Other plugins without a structured extractor
 * stay in the registry because Agent still supports `inspect` and Chromium-backed `render` for them.
 */
export const agentRegistryEntries = viewerRegistryEntries.filter((entry) => entry.manifest.id !== "hex-viewer");

const extractorCache = new Map<string, Promise<StructuredExtractor>>();

export async function loadExtractor(pluginId: string): Promise<StructuredExtractor> {
  const loader = extractorLoaders[pluginId];
  if (!loader) {
    throw new AgentError(
      "unsupported-capability",
      `Plugin "${pluginId}" does not support structured extraction.`,
      { pluginId },
    );
  }
  let cached = extractorCache.get(pluginId);
  if (!cached) {
    cached = loader().catch((error: unknown) => {
      extractorCache.delete(pluginId);
      throw error;
    });
    extractorCache.set(pluginId, cached);
  }
  return cached;
}

export async function capabilitiesOf(pluginId: string): Promise<AgentCapability[]> {
  if (!extractorLoaders[pluginId]) return [];
  const extractor = await loadExtractor(pluginId);
  return [
    "read",
    ...(extractor.query ? (["query"] as const) : []),
    ...(extractor.renderImage ? (["render"] as const) : []),
  ];
}

/** Zero-copy File wrapper with an empty name so `resolveViewerRegistrations` probes purely by content bytes. */
function withoutExtension(file: File): File {
  return new Proxy(file, {
    get(target, prop) {
      if (prop === "name") return "";
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export async function probeMagicRegistrations(
  file: File,
  excludeIds: ReadonlySet<string>,
  workspace: WorkspaceReader | undefined,
  signal: AbortSignal,
) {
  const remaining = agentRegistryEntries.filter((entry) => !excludeIds.has(entry.manifest.id));
  if (remaining.length === 0) return [];
  return resolveViewerRegistrations(withoutExtension(file), remaining, {
    signal,
    workspace,
    magicFallback: true,
  });
}

/** Routing runs here, not in the host process: probes parse untrusted bytes under the worker's limits. */
export async function route(
  file: File,
  workspace: WorkspaceReader | undefined,
  signal: AbortSignal,
  options: RouteOptions = {},
): Promise<RouteResult> {
  const excluded = options.excludePluginIds?.length ? new Set(options.excludePluginIds) : undefined;
  const eligible = excluded
    ? agentRegistryEntries.filter((entry) => !excluded.has(entry.manifest.id))
    : agentRegistryEntries;
  let resolved = await resolveViewerRegistrations(file, eligible, {
    signal,
    workspace,
    magicFallback: true,
  });
  if (resolved.length === 0) throw new AgentError("invalid-file", "No viewer recognizes this file.");

  let chosen = resolved[0];
  let capabilities = await capabilitiesOf(chosen.registration.manifest.id);

  if (options.requiredCapability && !capabilities.includes(options.requiredCapability)) {
    let matchedCapability = false;
    for (let index = 1; index < resolved.length; index += 1) {
      const candidate = resolved[index];
      const candidateCaps = await capabilitiesOf(candidate.registration.manifest.id);
      if (candidateCaps.includes(options.requiredCapability)) {
        chosen = candidate;
        capabilities = candidateCaps;
        matchedCapability = true;
        break;
      }
    }
    if (!matchedCapability && excluded && resolved.every((candidate) => candidate.matchedBy !== "magic")) {
      const tried = new Set<string>([...excluded, ...resolved.map((c) => c.registration.manifest.id)]);
      const magic = await probeMagicRegistrations(file, tried, workspace, signal);
      for (const candidate of magic) {
        const candidateCaps = await capabilitiesOf(candidate.registration.manifest.id);
        if (candidateCaps.includes(options.requiredCapability)) {
          chosen = candidate;
          capabilities = candidateCaps;
          resolved = [...magic, ...resolved];
          break;
        }
      }
    }
  }

  const pluginId = chosen.registration.manifest.id;
  return {
    pluginId,
    formatName: localizeText(chosen.registration.manifest.name, "en"),
    supportLevel: chosen.supportLevel,
    matchedBy: chosen.matchedBy ?? "extension",
    candidates: resolved.map(({ registration, supportLevel }) => ({ pluginId: registration.manifest.id, supportLevel })),
    capabilities,
    renderEngines: ["chromium", ...(capabilities.includes("render") ? (["node-pixel"] as const) : [])],
    targetSizeBytes: file.size,
  };
}

import { discoverBrowserExecutable } from "./browser-discovery";
import { listVendorCache } from "./cache";
import { pluginFormatCapabilities } from "./generated/format-capabilities";
import type { AgentCapability, AgentRenderEngine } from "@anyfile/viewer-protocol";
import { viewerRegistryEntries } from "@anyfile/viewer-registry";
import { AGENT_VERSION } from "./version";

export interface DoctorReport {
  readonly version: string;
  readonly node: string;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  /** Resolved Chromium-based executable path, or null when none was found. */
  readonly browser: string | null;
  /** Reason the browser is unavailable, when `browser` is null. */
  readonly browserError?: string;
  readonly vendorCacheRoot: string;
  readonly vendorCacheBytes: number;
  readonly vendorCacheEntries: number;
  readonly pluginCount: number;
}

/** Collects environment facts an Agent needs to self-diagnose a broken install. */
export async function collectDoctorReport(): Promise<DoctorReport> {
  let browser: string | null = null;
  let browserError: string | undefined;
  try {
    browser = discoverBrowserExecutable();
  } catch (error) {
    browserError = error instanceof Error ? error.message : String(error);
  }
  const cache = await listVendorCache();
  return {
    version: AGENT_VERSION,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    browser,
    ...(browserError ? { browserError } : {}),
    vendorCacheRoot: cache.root,
    vendorCacheBytes: cache.totalBytes,
    vendorCacheEntries: cache.entries.length,
    pluginCount: viewerRegistryEntries.length,
  };
}

export interface FormatListing {
  readonly id: string;
  readonly name: string;
  readonly domain: string;
  readonly extensions: readonly string[];
  readonly workspaceAccess: "none" | "optional" | "required";
  readonly extract: boolean;
  readonly sql: boolean;
  readonly renderImage: boolean;
  readonly openEntry: boolean;
  readonly capabilities: readonly AgentCapability[];
  readonly renderEngines: readonly AgentRenderEngine[];
}

/** Summarises every registered viewer plugin id, its extensions, and Agent capabilities. */
export function collectFormatListing(): FormatListing[] {
  return viewerRegistryEntries
    .map(({ manifest }) => {
      const caps = pluginFormatCapabilities[manifest.id];
      return {
        id: manifest.id,
        name: manifest.name.en,
        domain: caps?.domain ?? "unknown",
        extensions: [...new Set(manifest.formats.flatMap((format) => format.extensions))].sort(),
        workspaceAccess: manifest.workspaceAccess,
        extract: caps?.extract ?? false,
        sql: caps?.sql ?? false,
        renderImage: caps?.renderImage ?? false,
        openEntry: caps?.openEntry ?? false,
        capabilities: caps?.capabilities ?? [],
        renderEngines: caps?.renderEngines ?? [],
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

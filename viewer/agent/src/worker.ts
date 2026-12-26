import dgram from "node:dgram";
import net from "node:net";
import { parentPort, workerData } from "node:worker_threads";
import { basename } from "node:path";
import { viewerRegistryEntries } from "@anyfile/viewer-registry";
import {
  AgentError,
  isViewerAbortError,
  localizeText,
  resolveViewerRegistrations,
  type AgentCapability,
  type AgentFileError,
  type AgentRenderEngine,
  type BinarySource,
  type ExtractContext,
  type ExtractedEntryFile,
  type InspectPayload,
  type InspectResult,
  type QueryParams,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type VendorAssets,
  type WorkspaceReader,
} from "@anyfile/viewer-protocol";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";
import { normalizeMaxBytes, toAgentFileError, trimInspectPayload, trimReadResult } from "./budget";
import { DiskBinarySource, MemoryBinarySource, openDiskFile } from "./disk-io";
import { extractorLoaders } from "./generated/extractors";
import { encodePng, normalizeMaxDimension, readPngDimensions } from "./png";
import { searchExtractor, type SearchParams } from "./search";
import { createDiskWorkspaceReader } from "./security";
import { loadDefaultVendorManifest } from "./vendor-manifest";

export interface WorkerInitData {
  readonly vendorRoots?: readonly string[];
  readonly vendorManifest?: Readonly<Record<string, string>>;
}

export interface WorkerRequest {
  readonly id: number;
  readonly op: "route" | "inspect" | "read" | "search" | "query" | "render" | "extract-entry" | "cancel";
  readonly pluginId?: string;
  readonly filePath?: string;
  readonly size?: number;
  readonly mtimeMs?: number;
  /** Optional chain of embedded entry ids (archive member paths or email attachment ids) to open recursively. */
  readonly entryChain?: readonly string[];
  /** Optional plugin IDs to exclude when retrying routing after a candidate fails with `invalid-file`. */
  readonly excludePluginIds?: readonly string[];
  /** Optional capability required by the caller (`read` or `query`) so routing prefers capable candidates. */
  readonly requiredCapability?: "read" | "query";
  /** Directory sibling files may be read from; omitted when it lies outside the allowed roots. */
  readonly workspaceRoot?: string;
  readonly readParams?: ReadParams;
  readonly searchParams?: SearchParams;
  readonly queryParams?: QueryParams;
  readonly renderParams?: { readonly target?: string; readonly maxDimension?: number };
}

export interface WorkerVendorEnsureResult {
  readonly op: "vendor-ensure-result";
  readonly ensureId: number;
  readonly ok: boolean;
  readonly error?: AgentFileError;
}

export type HostToWorkerMessage = WorkerRequest | WorkerVendorEnsureResult;

export interface RouteResult {
  readonly pluginId: string;
  readonly formatName: string;
  readonly supportLevel: InspectResult["supportLevel"];
  readonly matchedBy: InspectResult["matchedBy"];
  readonly candidates: InspectResult["candidates"];
  readonly capabilities: readonly AgentCapability[];
  readonly renderEngines: readonly AgentRenderEngine[];
  readonly targetSizeBytes: number;
}

export interface WorkerResponse {
  readonly id: number;
  readonly ok: boolean;
  readonly result?: unknown;
  readonly error?: AgentFileError;
}

export interface WorkerVendorEnsureRequest {
  readonly type: "vendor-ensure";
  readonly ensureId: number;
  readonly path: string;
}

export type WorkerOutboundMessage = WorkerResponse | WorkerVendorEnsureRequest;

const initData = (workerData ?? null) as WorkerInitData | null;
const vendorManifest = initData?.vendorManifest ?? loadDefaultVendorManifest();
const localVendor = createNodeVendorAssets(initData?.vendorRoots, vendorManifest);
const pendingVendorEnsures = new Map<number, { readonly resolve: () => void; readonly reject: (error: unknown) => void }>();
const inflightVendorEnsures = new Map<string, Promise<void>>();
let nextVendorEnsureId = 1;

function requestHostVendorAsset(path: string): Promise<void> {
  if (!parentPort || !vendorManifest[path]) {
    return Promise.reject(new AgentError("runtime-unavailable", `Runtime asset /vendor/${path} is not available locally.`));
  }
  const existing = inflightVendorEnsures.get(path);
  if (existing) return existing;
  const ensureId = nextVendorEnsureId++;
  const promise = new Promise<void>((resolve, reject) => {
    pendingVendorEnsures.set(ensureId, { resolve, reject });
    parentPort!.postMessage({ type: "vendor-ensure", ensureId, path } satisfies WorkerVendorEnsureRequest);
  }).finally(() => {
    inflightVendorEnsures.delete(path);
  });
  inflightVendorEnsures.set(path, promise);
  return promise;
}

async function withOnDemandVendor<T>(path: string, load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    const message = error instanceof Error ? error.message : "";
    if (code !== "runtime-unavailable" || !message.includes("not available locally") || !parentPort || !vendorManifest[path]) {
      throw error;
    }
    await requestHostVendorAsset(path);
    return load();
  }
}

const vendor: VendorAssets = {
  bytes: (path) => withOnDemandVendor(path, () => localVendor.bytes(path)),
  url: (path) => withOnDemandVendor(path, () => localVendor.url(path)),
};
const extractorCache = new Map<string, Promise<StructuredExtractor>>();
const activeControllers = new Map<number, AbortController>();

function blockedNetworkError(): AgentError {
  return new AgentError("runtime-unavailable", "Network access is disabled inside the extraction worker.");
}

/** Blocks outbound network APIs inside the worker thread so untrusted files cannot trigger network I/O. */
export function installWorkerNetworkGuard(): void {
  globalThis.fetch = async () => {
    throw blockedNetworkError();
  };
  if ("WebSocket" in globalThis) {
    (globalThis as Record<string, unknown>).WebSocket = class BlockedWebSocket {
      constructor() {
        throw blockedNetworkError();
      }
    };
  }
  net.Socket.prototype.connect = function blockedConnect() {
    throw blockedNetworkError();
  };
  dgram.createSocket = (() => {
    throw blockedNetworkError();
  }) as typeof dgram.createSocket;
}

async function loadExtractor(pluginId: string): Promise<StructuredExtractor> {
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

function workspaceOf(req: WorkerRequest) {
  return req.workspaceRoot ? createDiskWorkspaceReader(req.workspaceRoot) : undefined;
}

async function capabilitiesOf(pluginId: string): Promise<AgentCapability[]> {
  if (!extractorLoaders[pluginId]) return [];
  const extractor = await loadExtractor(pluginId);
  return [
    "read",
    ...(extractor.query ? (["query"] as const) : []),
    ...(extractor.renderImage ? (["render"] as const) : []),
  ];
}

/**
 * Exclude the browser-only hex catch-all from Agent routing so unrecognized files are reported as
 * unsupported instead of falling back to hex-viewer. Other plugins without a structured extractor
 * stay in the registry because Agent still supports `inspect` and Chromium-backed `render` for them.
 */
const agentRegistryEntries = viewerRegistryEntries.filter((entry) => entry.manifest.id !== "hex-viewer");

interface RouteOptions {
  readonly excludePluginIds?: readonly string[];
  readonly requiredCapability?: "read" | "query";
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

async function probeMagicRegistrations(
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
async function route(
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

const MAX_NESTED_DEPTH = 4;
const MAX_NESTED_ENTRY_BYTES = 64 * 1024 * 1024;

interface ResolvedTarget {
  readonly file: File;
  readonly source: BinarySource & { close(): void };
  readonly workspace?: WorkspaceReader;
  readonly extracted?: ExtractedEntryFile;
}

async function openContainerEntry(
  current: ResolvedTarget,
  entryId: string,
  signal: AbortSignal,
): Promise<ExtractedEntryFile> {
  const resolved = await resolveViewerRegistrations(current.file, agentRegistryEntries, {
    signal,
    workspace: current.workspace,
    magicFallback: true,
  });
  if (resolved.length === 0) throw new AgentError("invalid-file", "No viewer recognizes this file.");

  const primaryPluginId = resolved[0].registration.manifest.id;
  const tried = new Set<string>();
  let lastInvalidError: AgentError | undefined;

  const tryCandidates = async (candidates: typeof resolved): Promise<ExtractedEntryFile | undefined> => {
    for (const candidate of candidates) {
      const pluginId = candidate.registration.manifest.id;
      if (tried.has(pluginId)) continue;
      tried.add(pluginId);
      if (!extractorLoaders[pluginId]) continue;
      const extractor = await loadExtractor(pluginId);
      if (typeof extractor.openEntry !== "function") continue;
      try {
        return await extractor.openEntry(
          {
            source: current.source,
            file: current.file,
            vendor,
            ...(current.workspace ? { workspace: current.workspace, relativePath: current.file.name } : {}),
            signal,
          },
          { entry: entryId, maxBytes: MAX_NESTED_ENTRY_BYTES },
        );
      } catch (error) {
        if (isViewerAbortError(error)) throw error;
        if (error instanceof AgentError && error.code === "invalid-file") {
          lastInvalidError ??= error;
          continue;
        }
        throw error;
      }
    }
    return undefined;
  };

  const direct = await tryCandidates(resolved);
  if (direct) return direct;

  if (resolved.every((candidate) => candidate.matchedBy !== "magic")) {
    const magic = await probeMagicRegistrations(current.file, tried, current.workspace, signal);
    const recovered = await tryCandidates(magic);
    if (recovered) return recovered;
  }

  if (lastInvalidError) throw lastInvalidError;
  throw new AgentError(
    "unsupported-capability",
    `Plugin "${primaryPluginId}" does not support reading embedded entries.`,
    { pluginId: primaryPluginId },
  );
}

async function resolveEntryChain(
  initial: ResolvedTarget,
  entryChain: readonly string[],
  signal: AbortSignal,
): Promise<ResolvedTarget> {
  if (entryChain.length > MAX_NESTED_DEPTH) {
    throw new AgentError(
      "resource-limit",
      `Nested entry depth (${entryChain.length}) exceeds the maximum supported depth (${MAX_NESTED_DEPTH}).`,
    );
  }
  let current = initial;
  try {
    for (const entryId of entryChain) {
      if (!entryId.trim()) {
        throw new AgentError("invalid-argument", "Nested entry id must not be empty.");
      }
      const extracted = await openContainerEntry(current, entryId, signal);
      current.source.close();
      const copied = new Uint8Array(extracted.bytes);
      current = {
        file: new File([copied], extracted.name, { type: extracted.mimeType ?? "" }),
        source: new MemoryBinarySource(extracted.name, copied),
        extracted: { ...extracted, bytes: copied },
      };
    }
    return current;
  } catch (error) {
    current.source.close();
    throw error;
  }
}

async function handleRequest(req: WorkerRequest): Promise<unknown> {
  const pluginId = req.pluginId ?? "";
  if (!req.filePath || typeof req.size !== "number" || typeof req.mtimeMs !== "number") {
    throw new AgentError("invalid-argument", "Missing file metadata for worker request.", { pluginId });
  }

  const controller = new AbortController();
  activeControllers.set(req.id, controller);
  try {
    const name = basename(req.filePath);
    const file = await openDiskFile(req.filePath, name, req.mtimeMs);
    const workspace = workspaceOf(req);
    const entryChain = req.entryChain ?? [];

    const routeOptions: RouteOptions = {
      excludePluginIds: req.excludePluginIds,
      requiredCapability: req.requiredCapability,
    };

    if (entryChain.length === 0) {
      if (req.op === "route") return await route(file, workspace, controller.signal, routeOptions);
      if (req.op === "extract-entry") {
        throw new AgentError("invalid-argument", "Missing entryChain for extract-entry operation.");
      }

      const extractor = await loadExtractor(pluginId);
      const source = new DiskBinarySource(req.filePath, req.size, name);
      try {
        return await runExtractor(req, extractor, {
          source,
          file,
          vendor,
          ...(workspace ? { workspace, relativePath: name } : {}),
          signal: controller.signal,
        });
      } finally {
        source.close();
      }
    }

    const resolved = await resolveEntryChain(
      { file, source: new DiskBinarySource(req.filePath, req.size, name), workspace },
      entryChain,
      controller.signal,
    );
    try {
      if (req.op === "route") return await route(resolved.file, resolved.workspace, controller.signal, routeOptions);
      if (req.op === "extract-entry") return resolved.extracted!;

      const extractor = await loadExtractor(pluginId);
      return await runExtractor(req, extractor, {
        source: resolved.source,
        file: resolved.file,
        vendor,
        signal: controller.signal,
      });
    } finally {
      resolved.source.close();
    }
  } finally {
    activeControllers.delete(req.id);
  }
}

async function runExtractor(req: WorkerRequest, extractor: StructuredExtractor, context: ExtractContext): Promise<unknown> {
  const pluginId = req.pluginId ?? "";
  if (req.op === "inspect") {
    const payload: InspectPayload = await extractor.inspect(context);
    return trimInspectPayload(payload);
  }

  if (req.op === "read") {
    const maxBytes = normalizeMaxBytes(req.readParams?.maxBytes);
    const result: ReadResult = await extractor.read(context, {
      ...req.readParams,
      maxBytes,
    });
    return trimReadResult(result, maxBytes);
  }

  if (req.op === "search") {
    if (!req.searchParams) {
      throw new AgentError("invalid-argument", "Missing search parameters.", { pluginId });
    }
    return await searchExtractor(pluginId, extractor, context, req.searchParams);
  }

  if (req.op === "query") {
    if (typeof extractor.query !== "function") {
      throw new AgentError(
        "unsupported-capability",
        `Plugin "${pluginId}" does not support SQL queries.`,
        { pluginId },
      );
    }
    const maxBytes = normalizeMaxBytes(req.queryParams?.maxBytes);
    const result: ReadResult = await extractor.query(context, {
      sql: req.queryParams?.sql ?? "",
      target: req.queryParams?.target,
      cursor: req.queryParams?.cursor,
      maxBytes,
    });
    return trimReadResult(result, maxBytes);
  }

  if (req.op === "render") {
    if (typeof extractor.renderImage !== "function") {
      throw new AgentError(
        "unsupported-capability",
        `Plugin "${pluginId}" does not support pure-pixel rendering.`,
        { pluginId },
      );
    }
    const maxDimension = normalizeMaxDimension(req.renderParams?.maxDimension);
    const rgba = await extractor.renderImage(context, {
      target: req.renderParams?.target,
      maxDimension,
    });
    const png = encodePng(rgba, maxDimension);
    const { width, height } = readPngDimensions(png);
    return { png, width, height };
  }

  throw new AgentError("unsupported-capability", `Unknown worker operation: ${String(req.op)}`, { pluginId });
}

if (parentPort) {
  installWorkerNetworkGuard();
  const port = parentPort;
  port.on("message", (msg: HostToWorkerMessage) => {
    void handleMessage(msg);
  });

  async function handleMessage(msg: HostToWorkerMessage): Promise<void> {
    if (msg.op === "vendor-ensure-result") {
      const entry = pendingVendorEnsures.get(msg.ensureId);
      if (!entry) return;
      pendingVendorEnsures.delete(msg.ensureId);
      if (msg.ok) {
        entry.resolve();
      } else {
        entry.reject(
          new AgentError(
            msg.error?.code ?? "runtime-unavailable",
            msg.error?.message ?? "Failed to fetch required /vendor/ runtime asset.",
            { pluginId: msg.error?.pluginId },
          ),
        );
      }
      return;
    }
    if (msg.op === "cancel") {
      activeControllers.get(msg.id)?.abort();
      return;
    }
    try {
      const result = await handleRequest(msg);
      const response: WorkerResponse = { id: msg.id, ok: true, result };
      port.postMessage(response);
    } catch (error) {
      const response: WorkerResponse = {
        id: msg.id,
        ok: false,
        error: toAgentFileError(error, msg.pluginId),
      };
      port.postMessage(response);
    }
  }
}

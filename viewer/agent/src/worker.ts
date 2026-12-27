import dgram from "node:dgram";
import net from "node:net";
import { parentPort } from "node:worker_threads";
import { basename } from "node:path";
import {
  AgentError,
  isViewerAbortError,
  resolveViewerRegistrations,
  type BinarySource,
  type ExtractContext,
  type ExtractedEntryFile,
  type InspectPayload,
  type ReadResult,
  type StructuredExtractor,
  type WorkspaceReader,
} from "@anyfile/viewer-protocol";
import { normalizeMaxBytes, toAgentFileError, trimInspectPayload, trimReadResult } from "./budget";
import { DiskBinarySource, MemoryBinarySource, openDiskFile } from "./disk-io";
import { extractorLoaders } from "./generated/extractors";
import { encodePng, normalizeMaxDimension, readPngDimensions } from "./png";
import { searchExtractor } from "./search";
import { createDiskWorkspaceReader } from "./security";
import {
  agentRegistryEntries,
  loadExtractor,
  probeMagicRegistrations,
  route,
  type RouteOptions,
} from "./worker-routing";
import {
  MAX_ROUTE_FALLBACK_ATTEMPTS,
  type CandidateFallbackOutcome,
  type HostToWorkerMessage,
  type RouteResult,
  type WorkerRequest,
  type WorkerResponse,
} from "./worker-types";
import { settleVendorEnsure, vendor } from "./worker-vendor";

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

function workspaceOf(req: WorkerRequest) {
  return req.workspaceRoot ? createDiskWorkspaceReader(req.workspaceRoot) : undefined;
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

/** Runs one operation against a single plugin chosen by `routeResult`. */
async function runForPlugin(
  req: WorkerRequest,
  pluginId: string,
  context: ExtractContext,
): Promise<unknown> {
  const extractor = await loadExtractor(pluginId);
  return await runExtractor({ ...req, pluginId }, extractor, context);
}

/**
 * Routes, runs the operation and retries the remaining candidates (including content-based magic
 * re-probing) when a candidate fails with `invalid-file` — all inside the worker so the host makes
 * a single IPC call instead of one `route` round trip per attempt.
 */
async function handleWithCandidateFallback(
  req: WorkerRequest,
  context: ExtractContext,
): Promise<CandidateFallbackOutcome> {
  const excluded: string[] = [];
  let firstInvalidError: AgentError | undefined;

  for (let attempt = 0; attempt < MAX_ROUTE_FALLBACK_ATTEMPTS; attempt += 1) {
    let routeResult: RouteResult;
    try {
      routeResult = await route(context.file, context.workspace, context.signal, {
        ...(excluded.length ? { excludePluginIds: excluded } : {}),
        ...(req.requiredCapability ? { requiredCapability: req.requiredCapability } : {}),
      });
    } catch (error) {
      if (firstInvalidError && error instanceof AgentError && error.code === "invalid-file") {
        throw firstInvalidError;
      }
      throw error;
    }

    if (req.requiredCapability && !routeResult.capabilities.includes(req.requiredCapability)) {
      if (firstInvalidError) throw firstInvalidError;
      throw new AgentError(
        "unsupported-capability",
        `Plugin "${routeResult.pluginId}" does not support ${req.requiredCapability}.`,
        { pluginId: routeResult.pluginId },
      );
    }

    try {
      const result = req.op === "inspect" && routeResult.capabilities.length === 0
        ? { metadata: { sizeBytes: routeResult.targetSizeBytes }, targets: [] }
        : await runForPlugin(req, routeResult.pluginId, context);
      return { route: routeResult, result };
    } catch (error) {
      if (
        error instanceof AgentError
        && error.code === "invalid-file"
        && !excluded.includes(routeResult.pluginId)
      ) {
        firstInvalidError ??= error;
        excluded.push(routeResult.pluginId);
        continue;
      }
      throw error;
    }
  }

  throw firstInvalidError ?? new AgentError("invalid-file", "No viewer recognizes this file.");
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

      const source = new DiskBinarySource(req.filePath, req.size, name);
      const context: ExtractContext = {
        source,
        file,
        vendor,
        ...(workspace ? { workspace, relativePath: name } : {}),
        signal: controller.signal,
      };
      try {
        if (req.candidateFallback) return await handleWithCandidateFallback(req, context);
        const extractor = await loadExtractor(pluginId);
        return await runExtractor(req, extractor, context);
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

      const context: ExtractContext = {
        source: resolved.source,
        file: resolved.file,
        vendor,
        signal: controller.signal,
      };
      if (req.candidateFallback) return await handleWithCandidateFallback(req, context);
      const extractor = await loadExtractor(pluginId);
      return await runExtractor(req, extractor, context);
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
      settleVendorEnsure(msg);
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

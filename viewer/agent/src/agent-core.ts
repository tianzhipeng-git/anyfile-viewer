import { dirname } from "node:path";
import {
  AgentError,
  DEFAULT_INSPECT_MAX_BYTES,
  type AgentFileError,
  type ExtractedEntryFile,
  type InspectPayload,
  type InspectResult,
  type QueryParams,
  type ReadParams,
  type ReadResult,
} from "@anyfile/viewer-protocol";
import { normalizeMaxBytes, toAgentFileError, trimInspectPayload } from "./budget";
import { ChromiumRenderer } from "./chromium-renderer";
import { normalizeMaxDimension } from "./png";
import { DEFAULT_SEARCH_TIMEOUT_MS, normalizeSearchParams, type SearchParams, type SearchResult } from "./search";
import { isWithinAllowedRoots, listAllowedDirectory, resolveAllowedFile, type AllowedDirectoryEntry } from "./security";
import {
  MAX_ROUTE_FALLBACK_ATTEMPTS,
  type CandidateFallbackOutcome,
  type RouteResult,
  type WorkerRequest,
} from "./worker-types";
import { DEFAULT_RENDER_TIMEOUT_MS, ExtractWorkerPool, type WorkerPoolOptions } from "./worker-pool";

export interface AgentServiceOptions extends WorkerPoolOptions {
  /** Whitelisted directories; all accessed paths must resolve inside one of these roots. */
  readonly allowedRoots: readonly string[];
  /** Optional override for the built renderer-host static directory. */
  readonly rendererHostDir?: string;
}

export interface EntryOptions {
  /** Optional chain of embedded entry ids inside archives or emails (e.g. `["inner.zip", "report.pdf"]`). */
  readonly entries?: readonly string[];
}

export interface ListDirectoryOptions {
  /** Optional case-insensitive substring matched against entry names. */
  readonly filter?: string;
  /** Max entries returned per page (default {@link DEFAULT_LIST_LIMIT}, max {@link MAX_LIST_LIMIT}). */
  readonly limit?: number;
  /** Opaque `nextCursor` from a previous listDirectory call (an entry offset). */
  readonly cursor?: string;
}

export const DEFAULT_LIST_LIMIT = 200;
export const MAX_LIST_LIMIT = 1000;
export const MAX_RENDER_BATCH_TARGETS = 50;
const TARGET_RANGE = /^(.+):(\d+)-(\d+)$/;

/**
 * Expands `<prefix>:<start>-<end>` (e.g. `page:1-5`) into individual target ids so callers can
 * request a contiguous run of pages, slides, or frames in one batch call.
 */
export function expandRenderTargets(targets: readonly string[]): readonly string[] {
  const expanded: string[] = [];
  for (const target of targets) {
    const match = TARGET_RANGE.exec(target);
    if (!match) {
      expanded.push(target);
      continue;
    }
    const [, prefix, rawStart, rawEnd] = match;
    const start = Number(rawStart);
    const end = Number(rawEnd);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
      throw new AgentError("invalid-argument", `Invalid target range "${target}": range endpoints must be safe integers.`);
    }
    if (end < start) {
      throw new AgentError("invalid-argument", `Invalid target range "${target}": the end must not be less than the start.`);
    }
    if (end - start + 1 > MAX_RENDER_BATCH_TARGETS) {
      throw new AgentError(
        "resource-limit",
        `Target range "${target}" exceeds the ${MAX_RENDER_BATCH_TARGETS}-target batch limit; narrow it or split the render call.`,
      );
    }
    for (let index = start; index <= end; index += 1) expanded.push(`${prefix}:${index}`);
  }
  return expanded;
}

export function normalizeListLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIST_LIMIT;
  return Math.min(MAX_LIST_LIMIT, Math.max(1, Math.floor(limit)));
}

function normalizeListOffset(cursor: string | undefined): number {
  if (!cursor) return 0;
  const parsed = Number(cursor);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}

export interface RenderParams extends EntryOptions {
  readonly target?: string;
  readonly maxDimension?: number;
}

export interface RenderResult {
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly pluginId: string;
  readonly engine: "node-pixel" | "chromium";
  readonly targetIgnored?: boolean;
}

export interface RenderBatchParams extends EntryOptions {
  readonly targets: readonly string[];
  readonly maxDimension?: number;
}

export interface RenderBatchItem {
  readonly target: string;
  readonly result?: RenderResult;
  readonly error?: AgentFileError;
}

export interface RenderBatchResult {
  readonly pluginId: string;
  readonly engine: "node-pixel" | "chromium";
  readonly items: readonly RenderBatchItem[];
}

type FileRequest = Pick<WorkerRequest, "filePath" | "size" | "mtimeMs" | "workspaceRoot" | "entryChain">;
type PublicRoute = Omit<RouteResult, "targetSizeBytes">;

/** Drops the internal `targetSizeBytes` field so only the public `InspectResult` route fields remain. */
function toPublicRoute(route: RouteResult): PublicRoute {
  const { pluginId, formatName, supportLevel, matchedBy, candidates, capabilities, renderEngines } = route;
  return { pluginId, formatName, supportLevel, matchedBy, candidates, capabilities, renderEngines };
}

function normalizeEntryChain(entries?: readonly string[]): readonly string[] | undefined {
  if (!entries || entries.length === 0) return undefined;
  return entries;
}

export class AgentService {
  private readonly allowedRoots: readonly string[];
  private readonly pool: ExtractWorkerPool;
  private readonly chromium: ChromiumRenderer;

  constructor(options: AgentServiceOptions) {
    this.allowedRoots = options.allowedRoots;
    this.pool = new ExtractWorkerPool(options);
    this.chromium = new ChromiumRenderer({
      persistent: options.persistent,
      idleTimeoutMs: options.idleTimeoutMs,
      rendererHostDir: options.rendererHostDir,
    });
  }

  /**
   * Checks the path against the allow-list and builds the worker file metadata (workspace root,
   * entry chain) shared by every request for that file.
   */
  private async fileRequest(inputPath: string, entries?: readonly string[]): Promise<FileRequest> {
    const { realPath, size, mtimeMs } = await resolveAllowedFile(inputPath, this.allowedRoots);
    const parent = dirname(realPath);
    const entryChain = normalizeEntryChain(entries);
    return {
      filePath: realPath,
      size,
      mtimeMs,
      ...(entryChain ? { entryChain } : {}),
      ...((await isWithinAllowedRoots(parent, this.allowedRoots)) ? { workspaceRoot: parent } : {}),
    };
  }

  /**
   * Runs one operation with in-worker candidate fallback: the worker routes the file, runs the
   * operation, and retries remaining candidates (with content-based magic re-probing) when a
   * candidate fails with `invalid-file` — one IPC round trip instead of one `route` per attempt.
   */
  private async runWithCandidateFallback<T = unknown>(
    inputPath: string,
    entries: readonly string[] | undefined,
    requiredCapability: "read" | "query" | undefined,
    request: Omit<WorkerRequest, "id" | "filePath" | "size" | "mtimeMs" | "workspaceRoot" | "entryChain">,
    options?: { readonly timeoutMs?: number },
  ): Promise<CandidateFallbackOutcome<T>> {
    const file = await this.fileRequest(inputPath, entries);
    return await this.pool.call<CandidateFallbackOutcome<T>>(
      {
        ...file,
        ...request,
        ...(requiredCapability ? { requiredCapability } : {}),
        candidateFallback: true,
      },
      options,
    );
  }

  /**
   * Host-side candidate fallback for operations that can run in either the worker or Chromium:
   * routes the file, runs the callback, and excludes the candidate (re-routing by extension then
   * content magic) when it fails with `invalid-file`.
   */
  private async withRouteFallback<T>(
    inputPath: string,
    entries: readonly string[] | undefined,
    run: (file: FileRequest, route: RouteResult) => Promise<T>,
  ): Promise<{ readonly route: RouteResult; readonly result: T }> {
    const file = await this.fileRequest(inputPath, entries);
    const excluded: string[] = [];
    let firstInvalidError: AgentError | undefined;
    for (let attempt = 0; attempt < MAX_ROUTE_FALLBACK_ATTEMPTS; attempt += 1) {
      let route: RouteResult;
      try {
        route = await this.pool.call<RouteResult>({
          op: "route",
          ...file,
          ...(excluded.length ? { excludePluginIds: excluded } : {}),
        });
      } catch (error) {
        if (firstInvalidError && error instanceof AgentError && error.code === "invalid-file") {
          throw firstInvalidError;
        }
        throw error;
      }
      try {
        return { route, result: await run(file, route) };
      } catch (error) {
        if (
          error instanceof AgentError
          && error.code === "invalid-file"
          && !excluded.includes(route.pluginId)
        ) {
          firstInvalidError ??= error;
          excluded.push(route.pluginId);
          continue;
        }
        throw error;
      }
    }
    throw firstInvalidError ?? new AgentError("invalid-file", "No viewer recognizes this file.");
  }

  /**
   * Lists immediate entries of an allowed directory so clients can discover files to inspect.
   * Applies an optional case-insensitive name filter, then offset/limit pagination so large
   * directories do not flood the caller. `nextCursor` is the offset to pass for the next page.
   */
  async listDirectory(
    dirPath: string,
    options: ListDirectoryOptions = {},
  ): Promise<{
    readonly path: string;
    readonly entries: readonly AllowedDirectoryEntry[];
    readonly total: number;
    readonly truncated: boolean;
    readonly nextCursor?: string;
  }> {
    const { realPath, entries } = await listAllowedDirectory(dirPath, this.allowedRoots);
    const needle = options.filter?.trim().toLowerCase();
    const matched = needle
      ? entries.filter((entry) => entry.name.toLowerCase().includes(needle))
      : entries;
    const offset = normalizeListOffset(options.cursor);
    const limit = normalizeListLimit(options.limit);
    const page = matched.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    const truncated = nextOffset < matched.length;
    return {
      path: realPath,
      entries: page,
      total: matched.length,
      truncated,
      ...(truncated ? { nextCursor: String(nextOffset) } : {}),
    };
  }

  async inspectFile(inputPath: string, options: EntryOptions = {}): Promise<InspectResult> {
    const { route, result } = await this.runWithCandidateFallback<InspectPayload>(
      inputPath,
      options.entries,
      undefined,
      { op: "inspect" },
    );
    const publicRoute = toPublicRoute(route);
    const routeOverhead = Buffer.byteLength(JSON.stringify(publicRoute), "utf8");
    const bounded = trimInspectPayload(result, Math.max(64, DEFAULT_INSPECT_MAX_BYTES - routeOverhead));
    return { ...publicRoute, ...bounded };
  }

  async readFile(
    inputPath: string,
    params: Partial<ReadParams> & EntryOptions = {},
  ): Promise<ReadResult & { readonly pluginId: string }> {
    const { entries, ...rest } = params;
    const readParams: ReadParams = { ...rest, maxBytes: normalizeMaxBytes(rest.maxBytes) };
    const { route, result } = await this.runWithCandidateFallback<ReadResult>(inputPath, entries, "read", {
      op: "read",
      readParams,
    });
    return { ...result, pluginId: route.pluginId };
  }

  async searchFile(
    inputPath: string,
    params: SearchParams & EntryOptions,
  ): Promise<SearchResult> {
    const { entries, ...rest } = params;
    const searchParams = normalizeSearchParams(rest);
    const { result } = await this.runWithCandidateFallback<SearchResult>(
      inputPath,
      entries,
      "read",
      { op: "search", searchParams },
      { timeoutMs: DEFAULT_SEARCH_TIMEOUT_MS },
    );
    return result;
  }

  async queryFile(
    inputPath: string,
    params: Omit<QueryParams, "maxBytes"> & { readonly maxBytes?: number } & EntryOptions,
  ): Promise<ReadResult & { readonly pluginId: string }> {
    const { entries, ...rest } = params;
    const queryParams: QueryParams = { ...rest, maxBytes: normalizeMaxBytes(rest.maxBytes) };
    const { route, result } = await this.runWithCandidateFallback<ReadResult>(inputPath, entries, "query", {
      op: "query",
      queryParams,
    });
    return { ...result, pluginId: route.pluginId };
  }

  async renderFile(inputPath: string, params: RenderParams = {}): Promise<RenderResult> {
    const maxDimension = normalizeMaxDimension(params.maxDimension);
    const { result } = await this.withRouteFallback<RenderResult>(
      inputPath,
      params.entries,
      async (file, route) => {
        if (route.capabilities.includes("render")) {
          const rendered = await this.pool.call<{ readonly png: Uint8Array; readonly width: number; readonly height: number }>(
            {
              op: "render",
              pluginId: route.pluginId,
              ...file,
              renderParams: { target: params.target, maxDimension },
            },
            { timeoutMs: DEFAULT_RENDER_TIMEOUT_MS },
          );
          return {
            png: rendered.png instanceof Uint8Array ? rendered.png : new Uint8Array(rendered.png),
            width: rendered.width,
            height: rendered.height,
            pluginId: route.pluginId,
            engine: "node-pixel",
          };
        }

        if (file.entryChain?.length) {
          const extracted = await this.pool.call<ExtractedEntryFile>({ op: "extract-entry", ...file });
          const fileBytes = extracted.bytes instanceof Uint8Array ? extracted.bytes : new Uint8Array(extracted.bytes);
          const rendered = await this.chromium.render({
            pluginId: route.pluginId,
            fileBytes,
            fileName: extracted.name,
            size: fileBytes.byteLength,
            mtimeMs: 0,
            target: params.target,
            maxDimension,
          });
          return {
            ...rendered,
            pluginId: route.pluginId,
            engine: "chromium",
          };
        }

        const rendered = await this.chromium.render({
          pluginId: route.pluginId,
          filePath: file.filePath!,
          size: file.size ?? 0,
          mtimeMs: file.mtimeMs ?? 0,
          workspaceRoot: file.workspaceRoot,
          target: params.target,
          maxDimension,
        });
        return {
          ...rendered,
          pluginId: route.pluginId,
          engine: "chromium",
        };
      },
    );
    return result;
  }

  async renderFileBatch(inputPath: string, params: RenderBatchParams): Promise<RenderBatchResult> {
    if (!Array.isArray(params.targets) || params.targets.length === 0) {
      throw new AgentError("invalid-argument", "At least one target is required for batch rendering.");
    }
    if (params.targets.some((target) => typeof target !== "string" || target.length === 0)) {
      throw new AgentError("invalid-argument", "All render targets must be non-empty strings.");
    }
    const targets = expandRenderTargets(params.targets);
    if (targets.length > MAX_RENDER_BATCH_TARGETS) {
      throw new AgentError(
        "resource-limit",
        `Batch render supports at most ${MAX_RENDER_BATCH_TARGETS} targets per call (got ${targets.length}).`,
      );
    }

    const maxDimension = normalizeMaxDimension(params.maxDimension);
    const { result } = await this.withRouteFallback<RenderBatchResult>(
      inputPath,
      params.entries,
      async (file, route) => {
        if (route.capabilities.includes("render")) {
          const items: RenderBatchItem[] = [];
          let firstInvalidError: AgentError | undefined;
          for (const target of targets) {
            try {
              const rendered = await this.pool.call<{ readonly png: Uint8Array; readonly width: number; readonly height: number }>(
                {
                  op: "render",
                  pluginId: route.pluginId,
                  ...file,
                  renderParams: { target, maxDimension },
                },
                { timeoutMs: DEFAULT_RENDER_TIMEOUT_MS },
              );
              items.push({
                target,
                result: {
                  png: rendered.png instanceof Uint8Array ? rendered.png : new Uint8Array(rendered.png),
                  width: rendered.width,
                  height: rendered.height,
                  pluginId: route.pluginId,
                  engine: "node-pixel",
                },
              });
            } catch (error) {
              if (error instanceof AgentError && error.code === "invalid-file") {
                firstInvalidError ??= error;
              }
              items.push({ target, error: toAgentFileError(error) });
            }
          }
          if (firstInvalidError && items.every((item) => item.error?.code === "invalid-file")) {
            throw firstInvalidError;
          }
          return { pluginId: route.pluginId, engine: "node-pixel", items };
        }

        const batchRequest = file.entryChain?.length
          ? await (async () => {
              const extracted = await this.pool.call<ExtractedEntryFile>({ op: "extract-entry", ...file });
              const fileBytes = extracted.bytes instanceof Uint8Array ? extracted.bytes : new Uint8Array(extracted.bytes);
              return {
                pluginId: route.pluginId,
                fileBytes,
                fileName: extracted.name,
                size: fileBytes.byteLength,
                mtimeMs: 0,
                targets,
                maxDimension,
              };
            })()
          : {
              pluginId: route.pluginId,
              filePath: file.filePath!,
              size: file.size ?? 0,
              mtimeMs: file.mtimeMs ?? 0,
              workspaceRoot: file.workspaceRoot,
              targets,
              maxDimension,
            };

        const renderedItems = await this.chromium.renderBatch(batchRequest);
        return {
          pluginId: route.pluginId,
          engine: "chromium",
          items: renderedItems.map((item) =>
            item.result
              ? {
                  target: item.target,
                  result: {
                    ...item.result,
                    pluginId: route.pluginId,
                    engine: "chromium",
                  },
                }
              : { target: item.target, error: item.error },
          ),
        };
      },
    );
    return result;
  }

  async dispose(): Promise<void> {
    await Promise.all([this.pool.dispose(), this.chromium.dispose()]);
  }
}

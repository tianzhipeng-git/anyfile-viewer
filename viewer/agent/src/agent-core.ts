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
import type { RouteResult, WorkerRequest } from "./worker";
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
const MAX_ROUTE_FALLBACK_ATTEMPTS = 5;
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

  /** Checks the path against the allow-list, then routes it inside the worker. */
  private async open(
    inputPath: string,
    entries?: readonly string[],
    options?: Pick<WorkerRequest, "excludePluginIds" | "requiredCapability">,
  ): Promise<{ readonly file: FileRequest; readonly route: RouteResult }> {
    const { realPath, size, mtimeMs } = await resolveAllowedFile(inputPath, this.allowedRoots);
    const parent = dirname(realPath);
    const entryChain = normalizeEntryChain(entries);
    const file: FileRequest = {
      filePath: realPath,
      size,
      mtimeMs,
      ...(entryChain ? { entryChain } : {}),
      ...((await isWithinAllowedRoots(parent, this.allowedRoots)) ? { workspaceRoot: parent } : {}),
    };
    return { file, route: await this.pool.call<RouteResult>({ op: "route", ...file, ...options }) };
  }

  /**
   * Routes a file and runs `run` against the chosen plugin, falling back to remaining candidates
   * (and content-based magic re-probing) if a candidate fails with `invalid-file`.
   */
  private async withCandidateFallback<T>(
    inputPath: string,
    entries: readonly string[] | undefined,
    requiredCapability: "read" | "query" | undefined,
    run: (opened: { readonly file: FileRequest; readonly route: RouteResult }) => Promise<T>,
  ): Promise<T> {
    const excluded: string[] = [];
    let firstInvalidError: AgentError | undefined;

    for (let attempt = 0; attempt < MAX_ROUTE_FALLBACK_ATTEMPTS; attempt += 1) {
      let opened: { readonly file: FileRequest; readonly route: RouteResult };
      try {
        opened = await this.open(inputPath, entries, {
          ...(excluded.length ? { excludePluginIds: excluded } : {}),
          ...(requiredCapability ? { requiredCapability } : {}),
        });
      } catch (error) {
        if (firstInvalidError && error instanceof AgentError && error.code === "invalid-file") {
          throw firstInvalidError;
        }
        throw error;
      }

      if (requiredCapability && !opened.route.capabilities.includes(requiredCapability)) {
        if (firstInvalidError) throw firstInvalidError;
        throw new AgentError(
          "unsupported-capability",
          `Plugin "${opened.route.pluginId}" does not support ${requiredCapability}.`,
          { pluginId: opened.route.pluginId },
        );
      }

      try {
        return await run(opened);
      } catch (error) {
        if (
          error instanceof AgentError
          && error.code === "invalid-file"
          && !excluded.includes(opened.route.pluginId)
        ) {
          firstInvalidError ??= error;
          excluded.push(opened.route.pluginId);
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
    return this.withCandidateFallback(inputPath, options.entries, undefined, async ({ file, route }) => {
      const { targetSizeBytes, ...publicRoute } = route;
      const payload: InspectPayload = publicRoute.capabilities.length
        ? await this.pool.call<InspectPayload>({ op: "inspect", pluginId: publicRoute.pluginId, ...file })
        : { metadata: { sizeBytes: targetSizeBytes }, targets: [] };
      const routeOverhead = Buffer.byteLength(JSON.stringify(publicRoute), "utf8");
      const bounded = trimInspectPayload(payload, Math.max(64, DEFAULT_INSPECT_MAX_BYTES - routeOverhead));
      return { ...publicRoute, ...bounded };
    });
  }

  async readFile(
    inputPath: string,
    params: Partial<ReadParams> & EntryOptions = {},
  ): Promise<ReadResult & { readonly pluginId: string }> {
    const { entries, ...rest } = params;
    const readParams: ReadParams = { ...rest, maxBytes: normalizeMaxBytes(rest.maxBytes) };
    return this.withCandidateFallback(inputPath, entries, "read", async ({ file, route }) => {
      const result = await this.pool.call<ReadResult>({ op: "read", pluginId: route.pluginId, ...file, readParams });
      return { ...result, pluginId: route.pluginId };
    });
  }

  async searchFile(
    inputPath: string,
    params: SearchParams & EntryOptions,
  ): Promise<SearchResult> {
    const { entries, ...rest } = params;
    const searchParams = normalizeSearchParams(rest);
    return this.withCandidateFallback(inputPath, entries, "read", async ({ file, route }) => (
      this.pool.call<SearchResult>(
        { op: "search", pluginId: route.pluginId, ...file, searchParams },
        { timeoutMs: DEFAULT_SEARCH_TIMEOUT_MS },
      )
    ));
  }

  async queryFile(
    inputPath: string,
    params: Omit<QueryParams, "maxBytes"> & { readonly maxBytes?: number } & EntryOptions,
  ): Promise<ReadResult & { readonly pluginId: string }> {
    const { entries, ...rest } = params;
    const queryParams: QueryParams = { ...rest, maxBytes: normalizeMaxBytes(rest.maxBytes) };
    return this.withCandidateFallback(inputPath, entries, "query", async ({ file, route }) => {
      const result = await this.pool.call<ReadResult>({ op: "query", pluginId: route.pluginId, ...file, queryParams });
      return { ...result, pluginId: route.pluginId };
    });
  }

  async renderFile(inputPath: string, params: RenderParams = {}): Promise<RenderResult> {
    const { file, route } = await this.open(inputPath, params.entries);
    const maxDimension = normalizeMaxDimension(params.maxDimension);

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

    const { file, route } = await this.open(inputPath, params.entries);
    const maxDimension = normalizeMaxDimension(params.maxDimension);

    if (route.capabilities.includes("render")) {
      const items: RenderBatchItem[] = [];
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
          items.push({ target, error: toAgentFileError(error) });
        }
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
  }

  async dispose(): Promise<void> {
    await Promise.all([this.pool.dispose(), this.chromium.dispose()]);
  }
}

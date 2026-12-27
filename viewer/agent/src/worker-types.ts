import type {
  AgentCapability,
  AgentFileError,
  AgentRenderEngine,
  InspectResult,
  QueryParams,
  ReadParams,
} from "@anyfile/viewer-protocol";
import type { SearchParams } from "./search";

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
  /**
   * When set, `pluginId` is ignored: the worker routes, runs the operation against the chosen
   * candidate, and retries the remaining candidates when a candidate fails with `invalid-file`.
   * Saves the host a `route` round trip per fallback attempt.
   */
  readonly candidateFallback?: boolean;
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

/** Max candidate plugins tried before giving up on an `invalid-file` fallback chain. */
export const MAX_ROUTE_FALLBACK_ATTEMPTS = 5;

/** What a `candidateFallback` worker request returns: the chosen route plus its operation result. */
export interface CandidateFallbackOutcome<T = unknown> {
  readonly route: RouteResult;
  readonly result: T;
}

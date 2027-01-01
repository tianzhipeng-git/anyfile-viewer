import {
  AgentError,
  DEFAULT_READ_MAX_BYTES,
  abortError,
  type ExtractContext,
  type ExtractorSession,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import { normalizeMaxBytes } from "./budget";

export const DEFAULT_SEARCH_MAX_MATCHES = 50;
export const HARD_SEARCH_MAX_MATCHES = 500;
export const DEFAULT_SEARCH_MAX_PER_TARGET = 10;
export const HARD_SEARCH_MAX_PER_TARGET = 100;
export const MAX_SEARCH_TARGETS = 200;
export const MAX_PAGES_PER_TARGET = 8;
export const MAX_SNIPPET_CHARS = 300;
export const DEFAULT_SEARCH_TIMEOUT_MS = 30_000;

export interface SearchParams {
  readonly query: string;
  readonly targets?: readonly string[];
  readonly caseSensitive?: boolean;
  readonly maxMatches?: number;
  readonly maxMatchesPerTarget?: number;
  readonly maxBytes?: number;
}

export interface SearchTargetHit {
  readonly target?: string;
  readonly title?: string;
  readonly kind?: string;
  readonly matches: readonly string[];
  readonly hasMoreInTarget?: boolean;
}

export interface SearchResult {
  readonly pluginId: string;
  readonly query: string;
  readonly caseSensitive: boolean;
  readonly totalMatches: number;
  readonly targetsScanned: number;
  readonly targetsTotal: number;
  readonly targetsSkipped: number;
  readonly truncated: boolean;
  readonly hits: readonly SearchTargetHit[];
}

const MARKDOWN_TABLE_SEPARATOR = /^\|\s*[-:]+(\s*\|\s*[-:]+)*\s*\|$/;
const ENVELOPE_OVERHEAD_BYTES = 180;
const encoder = new TextEncoder();

function utf8Bytes(text: string): number {
  return encoder.encode(text).byteLength;
}

function clampPositiveInt(value: number | undefined, fallback: number, hardMax: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.max(1, Math.min(Math.floor(value), hardMax));
}

export function normalizeSearchParams(params: SearchParams): {
  readonly query: string;
  readonly targets?: readonly string[];
  readonly caseSensitive: boolean;
  readonly maxMatches: number;
  readonly maxMatchesPerTarget: number;
  readonly maxBytes: number;
} {
  if (typeof params.query !== "string" || !params.query.trim()) {
    throw new AgentError("invalid-argument", "Search query must be a non-empty string.");
  }
  let targets: readonly string[] | undefined;
  if (params.targets !== undefined) {
    if (
      !Array.isArray(params.targets) ||
      params.targets.length === 0 ||
      params.targets.some((item) => typeof item !== "string" || !item.trim())
    ) {
      throw new AgentError("invalid-argument", "Parameter `targets` must be a non-empty array of strings.");
    }
    const deduped = [...new Set(params.targets)];
    if (deduped.length > MAX_SEARCH_TARGETS) {
      throw new AgentError(
        "resource-limit",
        `Search supports at most ${MAX_SEARCH_TARGETS} explicit targets per call (got ${deduped.length}).`,
      );
    }
    targets = deduped;
  }
  const maxMatches = clampPositiveInt(params.maxMatches, DEFAULT_SEARCH_MAX_MATCHES, HARD_SEARCH_MAX_MATCHES);
  const maxMatchesPerTarget = Math.min(
    maxMatches,
    clampPositiveInt(params.maxMatchesPerTarget, DEFAULT_SEARCH_MAX_PER_TARGET, HARD_SEARCH_MAX_PER_TARGET),
  );
  return {
    query: params.query.trim(),
    ...(targets ? { targets } : {}),
    caseSensitive: Boolean(params.caseSensitive),
    maxMatches,
    maxMatchesPerTarget,
    maxBytes: normalizeMaxBytes(params.maxBytes),
  };
}

/** Slices a line into a bounded snippet centered on the first match without splitting surrogate pairs. */
export function extractSnippet(line: string, matchIndex: number, matchLength: number, maxChars = MAX_SNIPPET_CHARS): string {
  const trimmed = line.trim();
  if (trimmed.length <= maxChars) return trimmed;

  const leadingTrimmed = line.length - line.trimStart().length;
  const adjustedIndex = Math.max(0, matchIndex - leadingTrimmed);
  const contextBefore = Math.floor((maxChars - Math.min(matchLength, maxChars)) / 3);
  let start = Math.max(0, adjustedIndex - contextBefore);
  let end = Math.min(trimmed.length, start + maxChars);
  if (end - start < maxChars && start > 0) {
    start = Math.max(0, end - maxChars);
  }
  // Avoid splitting UTF-16 surrogate pairs.
  if (start > 0 && start < trimmed.length) {
    const code = trimmed.charCodeAt(start);
    if (code >= 0xdc00 && code <= 0xdfff) start += 1;
  }
  if (end > start && end < trimmed.length) {
    const code = trimmed.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  }
  const core = trimmed.slice(start, end).trim();
  return `${start > 0 ? "…" : ""}${core}${end < trimmed.length ? "…" : ""}`;
}

interface ScanTarget {
  readonly id?: string;
  readonly title?: string;
  readonly kind?: string;
}

function isSkippableTargetError(error: unknown): boolean {
  if (error instanceof AgentError) {
    return error.code === "target-not-found" || error.code === "unsupported-capability";
  }
  return false;
}

export async function searchSession(
  pluginId: string,
  session: Pick<ExtractorSession, "inspect" | "read">,
  signal: AbortSignal,
  rawParams: SearchParams,
): Promise<SearchResult> {
  if (signal.aborted) throw abortError();
  const params = normalizeSearchParams(rawParams);
  const needle = params.caseSensitive ? params.query : params.query.toLowerCase();

  let targetsToScan: ScanTarget[];
  let targetsTotal: number;
  let targetsSkipped = 0;
  let truncated = false;
  const explicitTargets = params.targets !== undefined;

  if (explicitTargets) {
    targetsToScan = params.targets!.map((id) => ({ id }));
    targetsTotal = targetsToScan.length;
  } else {
    const inspected = await session.inspect(signal);
    if (signal.aborted) throw abortError();
    if (inspected.targets.length === 0) {
      targetsToScan = [{}];
      targetsTotal = 1;
    } else {
      const readable: TargetEntry[] = [];
      for (const entry of inspected.targets) {
        if (entry.kind === "attachment") {
          targetsSkipped += 1;
          continue;
        }
        readable.push(entry);
      }
      targetsTotal = readable.length;
      if (readable.length > MAX_SEARCH_TARGETS) {
        truncated = true;
      }
      if (inspected.targetsTruncated) {
        truncated = true;
      }
      targetsToScan = readable.slice(0, MAX_SEARCH_TARGETS).map((entry) => ({
        id: entry.id,
        title: entry.title,
        kind: entry.kind,
      }));
    }
  }

  const hits: SearchTargetHit[] = [];
  let totalMatches = 0;
  let targetsScanned = 0;
  let usedBytes = ENVELOPE_OVERHEAD_BYTES + utf8Bytes(pluginId) + utf8Bytes(params.query);
  let byteLimitHit = false;
  let matchLimitHit = false;

  for (let targetIndex = 0; targetIndex < targetsToScan.length; targetIndex += 1) {
    if (signal.aborted) throw abortError();
    if (totalMatches >= params.maxMatches || byteLimitHit) {
      truncated = true;
      break;
    }

    const target = targetsToScan[targetIndex];
    const matches: string[] = [];
    let hasMoreInTarget = false;
    let firstHeaderLine: string | undefined;
    let cursor: string | undefined;
    const seenCursors = new Set<string>();
    const targetHeaderBytes =
      64 + utf8Bytes(target.id ?? "") + utf8Bytes(target.title ?? "") + utf8Bytes(target.kind ?? "");
    let countedHeader = false;
    let skipped = false;

    for (let pageIndex = 0; pageIndex < MAX_PAGES_PER_TARGET; pageIndex += 1) {
      if (signal.aborted) throw abortError();
      let readResult;
      try {
        readResult = await session.read(
          {
            ...(target.id !== undefined ? { target: target.id } : {}),
            ...(cursor ? { cursor } : {}),
            filter: params.query,
            maxBytes: DEFAULT_READ_MAX_BYTES,
          },
          signal,
        );
      } catch (error) {
        if (!explicitTargets && pageIndex === 0 && isSkippableTargetError(error)) {
          targetsSkipped += 1;
          skipped = true;
          break;
        }
        throw error;
      }

      const lines = readResult.content.split(/\r?\n/);
      if (pageIndex === 0 && lines.length > 0 && lines[0].startsWith("|") && lines[0].endsWith("|")) {
        firstHeaderLine = lines[0];
      }

      for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
        const line = lines[lineIdx];
        if (!line.trim() || MARKDOWN_TABLE_SEPARATOR.test(line)) continue;
        if (pageIndex > 0 && lineIdx === 0 && firstHeaderLine && line === firstHeaderLine) continue;

        const haystack = params.caseSensitive ? line : line.toLowerCase();
        const matchIndex = haystack.indexOf(needle);
        if (matchIndex === -1) continue;

        if (matches.length >= params.maxMatchesPerTarget) {
          hasMoreInTarget = true;
          break;
        }
        if (totalMatches >= params.maxMatches) {
          hasMoreInTarget = true;
          matchLimitHit = true;
          truncated = true;
          break;
        }

        const snippet = extractSnippet(line, matchIndex, needle.length);
        const entryCost = utf8Bytes(JSON.stringify(snippet)) + 2 + (countedHeader ? 0 : targetHeaderBytes);
        if (usedBytes + entryCost > params.maxBytes) {
          hasMoreInTarget = true;
          byteLimitHit = true;
          truncated = true;
          break;
        }

        usedBytes += entryCost;
        countedHeader = true;
        matches.push(snippet);
        totalMatches += 1;
      }

      if (matchLimitHit || byteLimitHit) break;
      if (hasMoreInTarget) break;
      if (matches.length >= params.maxMatchesPerTarget) {
        if (readResult.nextCursor) hasMoreInTarget = true;
        break;
      }
      if (!readResult.nextCursor || seenCursors.has(readResult.nextCursor)) break;
      if (pageIndex === MAX_PAGES_PER_TARGET - 1) {
        hasMoreInTarget = true;
        truncated = true;
        break;
      }
      seenCursors.add(readResult.nextCursor);
      cursor = readResult.nextCursor;
    }

    if (!skipped) {
      targetsScanned += 1;
    }

    if (matches.length > 0) {
      hits.push({
        ...(target.id !== undefined ? { target: target.id } : {}),
        ...(target.title !== undefined ? { title: target.title } : {}),
        ...(target.kind !== undefined ? { kind: target.kind } : {}),
        matches,
        ...(hasMoreInTarget ? { hasMoreInTarget: true } : {}),
      });
    }

    if ((matchLimitHit || byteLimitHit) && targetIndex + 1 < targetsToScan.length) {
      truncated = true;
      break;
    }
  }

  return {
    pluginId,
    query: params.query,
    caseSensitive: params.caseSensitive,
    totalMatches,
    targetsScanned,
    targetsTotal,
    targetsSkipped,
    truncated,
    hits,
  };
}

export async function searchExtractor(
  pluginId: string,
  extractor: StructuredExtractor,
  context: ExtractContext,
  rawParams: SearchParams,
): Promise<SearchResult> {
  if (context.signal.aborted) throw abortError();
  if (typeof extractor.openSession === "function") {
    const session = await extractor.openSession(context);
    try {
      return await searchSession(pluginId, session, context.signal, rawParams);
    } finally {
      await session.dispose();
    }
  }
  return await searchSession(
    pluginId,
    {
      inspect: () => extractor.inspect(context),
      read: (params) => extractor.read(context, params),
    },
    context.signal,
    rawParams,
  );
}

export function formatSearchMarkdown(result: SearchResult): string {
  if (result.totalMatches === 0) {
    const suffix = result.truncated ? ", truncated" : "";
    return `No matches for "${result.query}" (scanned ${result.targetsScanned}/${result.targetsTotal} targets${suffix}).`;
  }
  const matchWord = result.totalMatches === 1 ? "match" : "matches";
  const truncNote = result.truncated ? ", truncated" : "";
  const lines: string[] = [
    `# Search results for "${result.query}" (${result.totalMatches} ${matchWord} across ${result.hits.length}/${result.targetsScanned} targets${truncNote})`,
  ];
  for (const hit of result.hits) {
    lines.push("");
    const heading = hit.target
      ? hit.title && hit.title !== hit.target
        ? `${hit.target} — ${hit.title}`
        : hit.target
      : hit.title ?? "(default)";
    lines.push(`## ${heading}`);
    for (const match of hit.matches) {
      if (match.startsWith("- ") || match.startsWith("| ")) {
        lines.push(match);
      } else {
        lines.push(`- ${match}`);
      }
    }
    if (hit.hasMoreInTarget) {
      lines.push("_(more matches in this target)_");
    }
  }
  return lines.join("\n");
}

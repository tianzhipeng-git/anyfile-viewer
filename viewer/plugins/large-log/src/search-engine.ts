import { abortError } from "@anyfile/viewer-protocol";

import {
  createEmptyLevelCounts,
  createTextDecoder,
  detectLogLevel,
  type LevelCounts,
  type LogLevel,
} from "./format";

export const STREAM_CHUNK_BYTES = 512 * 1024;
export const MAX_LINE_SCAN_BYTES = 64 * 1024;
export const DEFAULT_MAX_MATCHES = 200_000;
const PROGRESS_BATCH_BYTES = 4 * 1024 * 1024;

export interface ByteChunkReader {
  readonly size: number;
  read(offset: number, length: number, signal: AbortSignal): Promise<Uint8Array>;
}

export function createBlobChunkReader(blob: Blob): ByteChunkReader {
  return {
    size: blob.size,
    async read(offset: number, length: number, signal: AbortSignal): Promise<Uint8Array> {
      if (signal.aborted) throw abortError();
      const end = Math.min(blob.size, offset + length);
      const buffer = await blob.slice(offset, end).arrayBuffer();
      if (signal.aborted) throw abortError();
      return new Uint8Array(buffer);
    },
  };
}

export interface SearchFilterOptions {
  readonly query: string;
  readonly isRegex: boolean;
  readonly caseSensitive: boolean;
  readonly levels?: readonly LogLevel[];
  readonly encoding?: string;
  readonly maxMatches?: number;
}

export interface MatchedLineEntry {
  readonly lineNumber: number;
  readonly byteOffset: number;
  readonly byteLength: number;
  readonly level: LogLevel;
}

export interface SearchProgressUpdate {
  readonly scannedBytes: number;
  readonly totalBytes: number;
  readonly scannedLines: number;
  readonly totalMatches: number;
  readonly levelCounts: LevelCounts;
  readonly batch: readonly MatchedLineEntry[];
  readonly truncated: boolean;
  readonly done: boolean;
}

export interface CompiledMatcher {
  readonly test: (line: string) => boolean;
  readonly highlightRegex: RegExp | null;
}

export function compileSearchMatcher(
  query: string,
  isRegex: boolean,
  caseSensitive: boolean,
): CompiledMatcher {
  const trimmed = query;
  if (trimmed.length === 0) {
    return { test: () => true, highlightRegex: null };
  }
  if (isRegex) {
    const flags = caseSensitive ? "g" : "gi";
    const regex = new RegExp(trimmed, flags);
    return {
      test(line: string) {
        regex.lastIndex = 0;
        return regex.test(line);
      },
      highlightRegex: regex,
    };
  }
  const needle = caseSensitive ? trimmed : trimmed.toLowerCase();
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const highlightRegex = new RegExp(escaped, caseSensitive ? "g" : "gi");
  return {
    test(line: string) {
      return caseSensitive ? line.includes(needle) : line.toLowerCase().includes(needle);
    },
    highlightRegex,
  };
}

export async function runStreamingSearch(
  reader: ByteChunkReader,
  options: SearchFilterOptions,
  signal: AbortSignal,
  onProgress?: (update: SearchProgressUpdate) => void,
): Promise<SearchProgressUpdate> {
  if (signal.aborted) throw abortError();

  const matcher = compileSearchMatcher(options.query, options.isRegex, options.caseSensitive);
  const levelSet = options.levels && options.levels.length > 0 ? new Set<LogLevel>(options.levels) : null;
  const maxMatches = options.maxMatches ?? DEFAULT_MAX_MATCHES;
  const decoder = createTextDecoder(options.encoding ?? "utf-8");

  const levelCounts = createEmptyLevelCounts();
  let scannedBytes = 0;
  let scannedLines = 0;
  let totalMatches = 0;
  let truncated = false;
  let batch: MatchedLineEntry[] = [];
  let lastReportedBytes = 0;

  let carryBytes = new Uint8Array(0);
  let carryLineStartOffset = 0;
  let carryTotalLength = 0;

  const processLine = (lineBytes: Uint8Array, byteOffset: number, byteLength: number) => {
    scannedLines += 1;
    const text = decoder.decode(lineBytes);
    const level = detectLogLevel(text);
    levelCounts[level] += 1;

    if (levelSet && !levelSet.has(level)) return;
    if (!matcher.test(text)) return;

    if (totalMatches < maxMatches) {
      totalMatches += 1;
      batch.push({ lineNumber: scannedLines, byteOffset, byteLength, level });
    } else {
      truncated = true;
    }
  };

  while (scannedBytes < reader.size) {
    if (signal.aborted) throw abortError();
    const chunkOffset = scannedBytes;
    const chunk = await reader.read(chunkOffset, STREAM_CHUNK_BYTES, signal);
    if (signal.aborted) throw abortError();
    if (chunk.byteLength === 0) break;

    let cursor = 0;
    for (let i = 0; i < chunk.byteLength; i += 1) {
      if (chunk[i] !== 0x0a) continue;

      let lineEnd = i;
      if (lineEnd > cursor && chunk[lineEnd - 1] === 0x0d) {
        lineEnd -= 1;
      }

      if (carryBytes.byteLength > 0 || carryTotalLength > 0) {
        const segLen = lineEnd - cursor;
        const fullLen = carryTotalLength + segLen;
        let combined = carryBytes;
        if (carryBytes.byteLength < MAX_LINE_SCAN_BYTES && segLen > 0) {
          const take = Math.min(segLen, MAX_LINE_SCAN_BYTES - carryBytes.byteLength);
          combined = new Uint8Array(carryBytes.byteLength + take);
          combined.set(carryBytes, 0);
          combined.set(chunk.subarray(cursor, cursor + take), carryBytes.byteLength);
        }
        // Strip trailing CR if CR was at the end of previous chunk.
        let effectiveLen = fullLen;
        if (segLen === 0 && combined.byteLength > 0 && combined[combined.byteLength - 1] === 0x0d) {
          combined = combined.subarray(0, combined.byteLength - 1);
          effectiveLen = Math.max(0, effectiveLen - 1);
        }
        processLine(combined, carryLineStartOffset, effectiveLen);
        carryBytes = new Uint8Array(0);
        carryTotalLength = 0;
      } else {
        const rawSlice = chunk.subarray(cursor, Math.min(lineEnd, cursor + MAX_LINE_SCAN_BYTES));
        processLine(rawSlice, chunkOffset + cursor, lineEnd - cursor);
      }

      cursor = i + 1;
    }

    // Carry trailing partial line to next chunk (bounded by MAX_LINE_SCAN_BYTES).
    if (cursor < chunk.byteLength) {
      const rem = chunk.subarray(cursor);
      if (carryTotalLength === 0) {
        carryLineStartOffset = chunkOffset + cursor;
      }
      if (carryBytes.byteLength < MAX_LINE_SCAN_BYTES) {
        const take = Math.min(rem.byteLength, MAX_LINE_SCAN_BYTES - carryBytes.byteLength);
        const nextCarry = new Uint8Array(carryBytes.byteLength + take);
        nextCarry.set(carryBytes, 0);
        nextCarry.set(rem.subarray(0, take), carryBytes.byteLength);
        carryBytes = nextCarry;
      }
      carryTotalLength += rem.byteLength;
    }

    scannedBytes = chunkOffset + chunk.byteLength;

    if (onProgress && (scannedBytes - lastReportedBytes >= PROGRESS_BATCH_BYTES || batch.length >= 2000)) {
      lastReportedBytes = scannedBytes;
      const emitBatch = batch;
      batch = [];
      onProgress({
        scannedBytes,
        totalBytes: reader.size,
        scannedLines,
        totalMatches,
        levelCounts: { ...levelCounts },
        batch: emitBatch,
        truncated,
        done: false,
      });
    }
  }

  // Final line without trailing newline.
  if (carryTotalLength > 0) {
    let finalBytes = carryBytes;
    let finalLen = carryTotalLength;
    if (finalBytes.byteLength > 0 && finalBytes[finalBytes.byteLength - 1] === 0x0d) {
      finalBytes = finalBytes.subarray(0, finalBytes.byteLength - 1);
      finalLen = Math.max(0, finalLen - 1);
    }
    processLine(finalBytes, carryLineStartOffset, finalLen);
  }

  const finalUpdate: SearchProgressUpdate = {
    scannedBytes,
    totalBytes: reader.size,
    scannedLines,
    totalMatches,
    levelCounts: { ...levelCounts },
    batch,
    truncated,
    done: true,
  };
  onProgress?.(finalUpdate);
  return finalUpdate;
}

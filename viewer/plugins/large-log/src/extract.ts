import {
  AgentError,
  abortError,
  isViewerAbortError,
  parsePositionCursor,
  type ExtractContext,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
} from "@anyfile/viewer-protocol";

import {
  createTextDecoder,
  detectFileMode,
  detectLogLevel,
  parseDelimitedLine,
  tryParseJsonObject,
  type StreamFileMode,
} from "./format";
import { compileSearchMatcher, STREAM_CHUNK_BYTES } from "./search-engine";
import { alignUtf8End, alignUtf8Start, parseLogWindow } from "./window";

const PLUGIN_ID = "large-log-stream";
const SAMPLE_BYTES = 64 * 1024;
const MAX_LINE_EXTRACT_BYTES = 4096;
/** Cap scan per single `read()` call so filtered reads on multi-GB files stay bounded and resumable via cursor. */
const MAX_SCAN_PER_READ_BYTES = 8 * 1024 * 1024;

function parseFilterSpec(rawFilter: string | undefined): {
  readonly active: boolean;
  readonly test: (line: string) => boolean;
} {
  const trimmed = rawFilter?.trim() ?? "";
  if (!trimmed) return { active: false, test: () => true };

  // Support /pattern/flags syntax for regex filtering, otherwise case-insensitive substring.
  const regexLiteral = /^\/(.+)\/([a-z]*)$/.exec(trimmed);
  if (regexLiteral) {
    try {
      const regex = new RegExp(regexLiteral[1], regexLiteral[2].replace(/g/g, ""));
      return { active: true, test: (line) => regex.test(line) };
    } catch {
      throw new AgentError("invalid-argument", `Invalid regular expression filter: ${trimmed}`, {
        pluginId: PLUGIN_ID,
      });
    }
  }
  const matcher = compileSearchMatcher(trimmed, false, false);
  return { active: true, test: matcher.test };
}

async function readHeadSample(context: ExtractContext): Promise<{
  readonly mode: StreamFileMode;
  readonly bytes: Uint8Array;
  readonly lines: string[];
  readonly columns: string[];
  readonly sampleKeys: string[];
  readonly estimatedLines: number;
}> {
  if (context.signal.aborted) throw abortError();
  const sampleLen = Math.min(context.source.size, SAMPLE_BYTES);
  const bytes = sampleLen > 0
    ? await context.source.read(0, sampleLen, context.signal)
    : new Uint8Array(0);
  if (context.signal.aborted) throw abortError();

  for (let i = 0; i < bytes.byteLength; i += 1) {
    if (bytes[i] === 0) {
      throw new AgentError("invalid-file", "File contains NUL bytes and is not plain text or logs.", {
        pluginId: PLUGIN_ID,
      });
    }
  }

  const decoder = createTextDecoder("utf-8");
  const win = parseLogWindow(bytes, 0, context.source.size);
  const lines = win.rows.map((row) => decoder.decode(win.bytes.subarray(row.sliceStart, row.sliceEnd)));
  const mode = detectFileMode(context.source.name, lines.slice(0, 12).join("\n"));

  let columns: string[] = [];
  if ((mode === "csv" || mode === "tsv") && lines.length > 0) {
    columns = parseDelimitedLine(lines[0], mode === "tsv" ? "\t" : ",").slice(0, 128);
  }

  let sampleKeys: string[] = [];
  if (mode === "jsonl") {
    const keySet = new Set<string>();
    for (const line of lines.slice(0, 20)) {
      const obj = tryParseJsonObject(line);
      if (obj) {
        for (const key of Object.keys(obj)) keySet.add(key);
      }
      if (keySet.size >= 64) break;
    }
    sampleKeys = [...keySet];
  }

  const estimatedLines = context.source.size === 0
    ? 0
    : Math.max(lines.length, Math.round(context.source.size / Math.max(win.avgBytesPerRow, 1)));

  return { mode, bytes, lines, columns, sampleKeys, estimatedLines };
}

async function readWindowRange(
  context: ExtractContext,
  startOffset: number,
  endOffset: number,
  params: ReadParams,
): Promise<ReadResult> {
  const filter = parseFilterSpec(params.filter);
  const decoder = createTextDecoder("utf-8");
  const encoder = new TextEncoder();

  const maxBytes = Math.max(1024, params.maxBytes);
  const outLines: string[] = [];
  let usedBytes = 0;
  let scannedBytes = 0;
  let offset = Math.max(0, Math.min(startOffset, endOffset));
  let hitBudget = false;
  let carry = new Uint8Array(0);
  let carryStart = offset;

  const tryPushLine = (lineBytes: Uint8Array, lineStartOffset: number, nextOffset: number): boolean => {
    const capped = lineBytes.byteLength > MAX_LINE_EXTRACT_BYTES
      ? lineBytes.subarray(0, alignUtf8End(lineBytes, MAX_LINE_EXTRACT_BYTES))
      : lineBytes;
    const text = decoder.decode(capped);
    if (filter.active && !filter.test(text)) return true;

    const level = detectLogLevel(text);
    const prefix = level !== "unknown" ? `[${level.toUpperCase()}] ` : "";
    const formatted = `${lineStartOffset}: ${prefix}${text}`;
    const lineByteSize = encoder.encode(formatted).byteLength + 1;
    if (outLines.length > 0 && usedBytes + lineByteSize > maxBytes) {
      offset = lineStartOffset;
      hitBudget = true;
      return false;
    }
    outLines.push(formatted);
    usedBytes += lineByteSize;
    offset = nextOffset;
    return usedBytes < maxBytes;
  };

  let scanPos = offset;
  while (scanPos < endOffset && !hitBudget && scannedBytes < MAX_SCAN_PER_READ_BYTES) {
    if (context.signal.aborted) throw abortError();
    const readLen = Math.min(STREAM_CHUNK_BYTES, endOffset - scanPos);
    const chunk = await context.source.read(scanPos, readLen, context.signal);
    if (context.signal.aborted) throw abortError();
    if (chunk.byteLength === 0) break;
    if (scannedBytes === 0 && chunk.includes(0)) {
      throw new AgentError("invalid-file", "File contains NUL bytes and is not plain text or logs.", {
        pluginId: PLUGIN_ID,
      });
    }

    scannedBytes += chunk.byteLength;
    let cursor = 0;
    for (let i = 0; i < chunk.byteLength; i += 1) {
      if (chunk[i] !== 0x0a) continue;
      let lineEnd = i;
      if (lineEnd > cursor && chunk[lineEnd - 1] === 0x0d) lineEnd -= 1;

      let lineBytes: Uint8Array;
      let lineStart: number;
      if (carry.byteLength > 0) {
        const take = Math.min(lineEnd - cursor, Math.max(0, MAX_LINE_EXTRACT_BYTES - carry.byteLength));
        lineBytes = new Uint8Array(carry.byteLength + take);
        lineBytes.set(carry, 0);
        lineBytes.set(chunk.subarray(cursor, cursor + take), carry.byteLength);
        lineStart = carryStart;
        carry = new Uint8Array(0);
      } else {
        lineBytes = chunk.subarray(cursor, lineEnd);
        lineStart = scanPos + cursor;
      }

      const nextPos = scanPos + i + 1;
      cursor = i + 1;
      if (!tryPushLine(lineBytes, lineStart, nextPos)) {
        scanPos = offset;
        break;
      }
    }

    if (hitBudget) break;

    if (cursor < chunk.byteLength) {
      const rem = chunk.subarray(cursor);
      if (carry.byteLength === 0) carryStart = scanPos + cursor;
      if (carry.byteLength < MAX_LINE_EXTRACT_BYTES) {
        const take = Math.min(rem.byteLength, MAX_LINE_EXTRACT_BYTES - carry.byteLength);
        const merged = new Uint8Array(carry.byteLength + take);
        merged.set(carry, 0);
        merged.set(rem.subarray(0, take), carry.byteLength);
        carry = merged;
      }
    }
    scanPos += chunk.byteLength;
    offset = scanPos;
  }

  if (!hitBudget && scanPos >= endOffset && carry.byteLength > 0) {
    tryPushLine(carry, carryStart, endOffset);
  }

  const truncated = offset < endOffset;
  return {
    content: outLines.join("\n"),
    contentType: "text",
    truncated,
    ...(truncated ? { nextCursor: `offset:${offset}` } : {}),
    ...(filter.active ? { filterApplied: true } : {}),
  };
}

const extractor: StructuredExtractor = {
  async inspect(context) {
    try {
      const sample = await readHeadSample(context);
      const levelSampleCounts: Record<string, number> = {};
      for (const line of sample.lines.slice(0, 200)) {
        const level = detectLogLevel(line);
        if (level !== "unknown") {
          levelSampleCounts[level] = (levelSampleCounts[level] ?? 0) + 1;
        }
      }
      return {
        metadata: {
          mode: sample.mode,
          fileSize: context.source.size,
          estimatedLines: sample.estimatedLines,
          ...(sample.columns.length > 0 ? { columns: sample.columns } : {}),
          ...(sample.sampleKeys.length > 0 ? { sampleKeys: sample.sampleKeys } : {}),
          ...(Object.keys(levelSampleCounts).length > 0 ? { sampleLevels: levelSampleCounts } : {}),
        },
        targets: [
          { id: "lines", title: "Stream lines (supports /regex/ or substring filter)", kind: "text", size: context.source.size },
          { id: "head", title: "Head (first 64 KiB)", kind: "text", size: Math.min(context.source.size, SAMPLE_BYTES) },
          { id: "tail", title: "Tail (last 64 KiB)", kind: "text", size: Math.min(context.source.size, SAMPLE_BYTES) },
        ],
      };
    } catch (error) {
      if (isViewerAbortError(error) || error instanceof AgentError) throw error;
      throw new AgentError("invalid-file", error instanceof Error ? error.message : "Failed to inspect log file.", {
        pluginId: PLUGIN_ID,
        cause: error,
      });
    }
  },

  async read(context, params) {
    try {
      const target = params.target ?? "lines";
      const fileSize = context.source.size;
      if (target === "lines") {
        const start = parsePositionCursor(params.cursor, "offset:", PLUGIN_ID);
        return await readWindowRange(context, start, fileSize, params);
      }
      if (target === "head") {
        const start = parsePositionCursor(params.cursor, "offset:", PLUGIN_ID);
        return await readWindowRange(context, start, Math.min(fileSize, SAMPLE_BYTES), params);
      }
      if (target === "tail") {
        const rawTailStart = Math.max(0, fileSize - SAMPLE_BYTES);
        let tailStart = rawTailStart;
        if (rawTailStart > 0) {
          const probe = await context.source.read(rawTailStart, Math.min(4096, fileSize - rawTailStart), context.signal);
          const aligned = alignUtf8Start(probe, 0);
          const nl = probe.indexOf(0x0a, aligned);
          tailStart = nl !== -1 && nl + 1 < probe.byteLength ? rawTailStart + nl + 1 : rawTailStart + aligned;
        }
        const cursorOffset = params.cursor ? parsePositionCursor(params.cursor, "offset:", PLUGIN_ID) : tailStart;
        const start = Math.max(tailStart, cursorOffset);
        return await readWindowRange(context, start, fileSize, params);
      }
      throw new AgentError("target-not-found", `Unknown log target: "${target}".`, { pluginId: PLUGIN_ID });
    } catch (error) {
      if (isViewerAbortError(error) || error instanceof AgentError) throw error;
      throw new AgentError("invalid-file", error instanceof Error ? error.message : "Failed to read log file.", {
        pluginId: PLUGIN_ID,
        cause: error,
      });
    }
  },
};

export default extractor;

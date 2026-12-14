import {
  AgentError,
  HARD_READ_MAX_BYTES,
  abortError,
  isViewerAbortError,
  paginateLines,
  parsePositionCursor,
  truncateUtf8,
  type ExtractContext,
  type InspectPayload,
  type JsonValue,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import {
  buildDscInfo,
  extractShownStrings,
  HEADER_SCAN_BYTES,
  isDosEps,
  TRAILER_SCAN_BYTES,
  type DscInfo,
} from "./dsc";

const PLUGIN_ID = "postscript-document";
/** Maximum source bytes scanned for shown-string harvesting and filtered source reads. */
const TEXT_SCAN_BYTES = 4 * 1024 * 1024;
const SOURCE_CHUNK_BYTES = 64 * 1024;
const utf8Encoder = new TextEncoder();
const latin1Decoder = new TextDecoder("latin1");

function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

async function readSourcePage(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
  const limit = Math.max(0, Math.min(params.maxBytes, HARD_READ_MAX_BYTES));
  const startOffset = parsePositionCursor(params.cursor, "offset:", PLUGIN_ID);
  const totalSize = context.source.size;
  if (startOffset > totalSize) {
    throw new AgentError("target-not-found", `Cursor offset ${startOffset} is out of range.`, {
      pluginId: PLUGIN_ID,
    });
  }

  const filter = params.filter && params.filter.trim().length > 0 ? params.filter.toLowerCase() : undefined;
  const filterApplied = filter !== undefined ? true : undefined;
  if (startOffset === totalSize) {
    return {
      content: "",
      contentType: "text",
      truncated: false,
      ...(filterApplied !== undefined ? { filterApplied } : {}),
    };
  }

  const chunkSize = filter
    ? SOURCE_CHUNK_BYTES
    : Math.min(SOURCE_CHUNK_BYTES, Math.max(limit * 2, 4096));
  const scanLimit = filter ? TEXT_SCAN_BYTES : Math.max(limit * 2, SOURCE_CHUNK_BYTES);

  const selected: string[] = [];
  let usedBytes = 0;
  let cut = false;
  let readPos = startOffset;
  let lineStart = startOffset;
  let nextOffset = startOffset;
  let pending = "";

  const emitLine = (rawLine: string, afterLineOffset: number): boolean => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (filter && !line.toLowerCase().includes(filter)) {
      nextOffset = afterLineOffset;
      return true;
    }
    const lineBytes = utf8ByteLength(line) + (selected.length > 0 ? 1 : 0);
    if (usedBytes + lineBytes > limit) {
      if (selected.length === 0) {
        const clipped = truncateUtf8(line, limit).text;
        selected.push(clipped);
        usedBytes = utf8ByteLength(clipped);
        cut = true;
        nextOffset = clipped.length < rawLine.length ? lineStart + clipped.length : afterLineOffset;
      } else {
        nextOffset = lineStart;
      }
      return false;
    }
    selected.push(line);
    usedBytes += lineBytes;
    nextOffset = afterLineOffset;
    return true;
  };

  let stopped = false;
  while (!stopped && readPos < totalSize && readPos - startOffset < scanLimit) {
    const toRead = Math.min(chunkSize, totalSize - readPos, scanLimit - (readPos - startOffset));
    const chunk = await readRange(context, readPos, toRead);
    if (chunk.byteLength === 0) break;
    const text = latin1Decoder.decode(chunk);
    readPos += chunk.byteLength;

    let pos = 0;
    while (pos < text.length) {
      const nl = text.indexOf("\n", pos);
      if (nl === -1) {
        pending += text.slice(pos);
        if (!filter && utf8ByteLength(pending) >= limit) {
          if (selected.length === 0) {
            const clipped = truncateUtf8(pending, limit).text;
            selected.push(clipped);
            cut = true;
            nextOffset = lineStart + clipped.length;
          } else {
            nextOffset = lineStart;
          }
          pending = "";
          stopped = true;
        }
        break;
      }
      const rawLine = pending + text.slice(pos, nl);
      const afterLineOffset = lineStart + rawLine.length + 1;
      pending = "";
      if (!emitLine(rawLine, afterLineOffset)) {
        stopped = true;
        break;
      }
      lineStart = afterLineOffset;
      pos = nl + 1;
    }
  }

  if (!stopped && pending.length > 0) {
    if (readPos >= totalSize) {
      emitLine(pending, totalSize);
    } else {
      nextOffset = lineStart;
    }
  }

  const hasMore = nextOffset < totalSize;
  return {
    content: selected.join("\n"),
    contentType: "text",
    ...(hasMore && nextOffset > startOffset ? { nextCursor: `offset:${nextOffset}` } : {}),
    truncated: hasMore || cut,
    ...(filterApplied !== undefined ? { filterApplied } : {}),
  };
}

async function readRange(
  context: ExtractContext,
  offset: number,
  length: number,
): Promise<Uint8Array> {
  const end = Math.min(offset + length, context.source.size);
  if (end <= offset) return new Uint8Array(0);
  return context.source.read(offset, end - offset, context.signal);
}

async function readDsc(context: ExtractContext): Promise<DscInfo> {
  const headerBytes = await readRange(context, 0, HEADER_SCAN_BYTES);
  const trailerOffset = Math.max(0, context.source.size - TRAILER_SCAN_BYTES);
  // Skip the trailer read when it overlaps the header region we already have.
  const trailerBytes =
    trailerOffset <= HEADER_SCAN_BYTES
      ? new Uint8Array(0)
      : await readRange(context, trailerOffset, TRAILER_SCAN_BYTES);
  return buildDscInfo(headerBytes, trailerBytes);
}

function dscMetadata(info: DscInfo, sizeBytes: number): Record<string, JsonValue> {
  const metadata: Record<string, JsonValue> = {
    container: info.container,
    header: info.header || info.container,
    sizeBytes,
    dscFields: info.dsc,
  };
  if (info.pageCount !== undefined) metadata.pageCount = info.pageCount;
  if (info.boundingBox) metadata.boundingBox = [...info.boundingBox];
  if (info.width !== undefined) metadata.width = info.width;
  if (info.height !== undefined) metadata.height = info.height;
  return metadata;
}

function mapError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "Failed to read PostScript file.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

const postscriptExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    if (context.signal.aborted) throw abortError();
    let info: DscInfo;
    try {
      info = await readDsc(context);
    } catch (error) {
      mapError(error);
    }

    if (!info.header && !isDosEps(await readRange(context, 0, 32))) {
      throw new AgentError("invalid-file", "Not a PostScript/EPS document.", { pluginId: PLUGIN_ID });
    }

    const targets: TargetEntry[] = [
      { id: "metadata", title: "DSC metadata", kind: "dsc" },
      { id: "text", title: "Shown text", kind: "text" },
      { id: "source", title: "PostScript source", kind: "text", size: context.source.size },
    ];

    return { metadata: dscMetadata(info, context.source.size), targets };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    if (context.signal.aborted) throw abortError();
    const target = params.target ?? "metadata";

    if (target === "metadata") {
      const info = await readDsc(context);
      const json = JSON.stringify(dscMetadata(info, context.source.size), null, 2);
      let lines = json.split("\n");
      let filterApplied: boolean | undefined;
      if (params.filter && params.filter.trim().length > 0) {
        const needle = params.filter.toLowerCase();
        lines = lines.filter((line) => line.toLowerCase().includes(needle));
        filterApplied = true;
      }
      const page = paginateLines(lines, params.cursor, params.maxBytes, PLUGIN_ID);
      const whole = !page.truncated && !params.cursor && !filterApplied;
      return {
        content: page.content,
        contentType: whole ? "json" : "text",
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
        truncated: page.truncated,
        ...(filterApplied !== undefined ? { filterApplied } : {}),
      };
    }

    if (target === "text") {
      const scanLength = Math.min(context.source.size, TEXT_SCAN_BYTES);
      const bytes = await readRange(context, 0, scanLength);
      const strings = extractShownStrings(new TextDecoder("latin1").decode(bytes));
      let lines = strings;
      let filterApplied: boolean | undefined;
      if (params.filter && params.filter.trim().length > 0) {
        const needle = params.filter.toLowerCase();
        lines = lines.filter((line) => line.toLowerCase().includes(needle));
        filterApplied = true;
      }
      const page = paginateLines(lines, params.cursor, params.maxBytes, PLUGIN_ID);
      return {
        content: page.content,
        contentType: "text",
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
        truncated: page.truncated,
        ...(filterApplied !== undefined ? { filterApplied } : {}),
      };
    }

    if (target === "source") {
      return readSourcePage(context, params);
    }

    throw new AgentError("target-not-found", `PostScript target not found: "${target}".`, {
      pluginId: PLUGIN_ID,
    });
  },
};

export default postscriptExtractor;

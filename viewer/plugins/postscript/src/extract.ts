import {
  AgentError,
  abortError,
  isViewerAbortError,
  paginateLines,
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
/** Maximum source bytes scanned for shown-string harvesting. */
const TEXT_SCAN_BYTES = 4 * 1024 * 1024;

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
      const bytes = await readRange(context, 0, context.source.size);
      const allLines = new TextDecoder("latin1").decode(bytes).split(/\r?\n/);
      let lines = allLines;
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

    throw new AgentError("target-not-found", `PostScript target not found: "${target}".`, {
      pluginId: PLUGIN_ID,
    });
  },
};

export default postscriptExtractor;

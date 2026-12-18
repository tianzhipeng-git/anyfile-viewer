import {
  AgentError,
  ViewerError,
  abortError,
  isViewerAbortError,
  parsePositionCursor,
  renderMarkdownTablePage,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import { loadPickleDocument, type PickleDocument } from "./parser";

const PLUGIN_ID = "pickle-inspector";
const GLOBAL_COLUMNS = ["Module", "Name", "Count", "Suspicious"];
const OPCODE_COLUMNS = ["Offset", "Opcode", "Argument"];
const ENTRY_COLUMNS = ["Name", "Size", "Compressed"];

async function load(context: ExtractContext): Promise<PickleDocument> {
  if (context.signal.aborted) throw abortError();
  try {
    return await loadPickleDocument(context.file, context.signal);
  } catch (error) {
    if (isViewerAbortError(error)) throw error;
    if (error instanceof ViewerError) {
      throw new AgentError(error.code === "resource-limit" ? "resource-limit" : "invalid-file", error.message, { pluginId: PLUGIN_ID });
    }
    throw new AgentError("invalid-file", "The file is damaged or is not a valid Python pickle.", { pluginId: PLUGIN_ID, cause: error });
  }
}

function documentMetadata(document: PickleDocument, sizeBytes: number) {
  return {
    container: document.container,
    protocol: document.protocol,
    opcodeCount: document.opcodeCount,
    complete: document.complete,
    scanTruncated: document.scanTruncated,
    memoCount: document.memoCount,
    globalCount: document.globalCount,
    uniqueGlobalCount: document.globals.length,
    suspiciousCount: document.suspiciousCount,
    tensorRebuildCount: document.tensorRebuildCount,
    ...(document.archivePath ? { archivePath: document.archivePath, archiveEntryCount: document.archiveEntryCount } : {}),
    sizeBytes,
  };
}

function pageOrThrow(
  columns: readonly string[],
  rows: readonly string[][],
  total: number,
  params: ReadParams,
): ReadResult {
  const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
  if (start > total) throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
  const needle = params.filter?.trim().toLowerCase();
  const page = renderMarkdownTablePage({
    columns,
    rows: rows.slice(start).map((row) => (!needle || row.some((value) => value.toLowerCase().includes(needle)) ? row : null)),
    start,
    maxBytes: params.maxBytes,
    cursorPrefix: "row:",
  });
  return needle ? { ...page, filterApplied: true } : page;
}

function globalRows(document: PickleDocument): string[][] {
  return document.globals.map((entry) => [entry.module, entry.name, String(entry.count), entry.suspicious ? "yes" : ""]);
}

function opcodeRows(document: PickleDocument): string[][] {
  return document.opcodes.map((opcode) => [String(opcode.offset), opcode.name, opcode.argument ?? ""]);
}

function entryRows(document: PickleDocument): string[][] {
  return (document.archiveEntries ?? []).map((entry) => [entry.name, String(entry.size), String(entry.compressedSize)]);
}

const pickleInspectorExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const document = await load(context);
    const targets: TargetEntry[] = [
      { id: "globals", title: "Global references", kind: "table", size: document.globals.length },
      { id: "opcodes", title: "Pickle opcodes", kind: "table", size: document.opcodeCount },
    ];
    if (document.archiveEntries) {
      targets.push({ id: "entries", title: "Archive entries", kind: "table", size: document.archiveEntries.length });
    }
    return { metadata: documentMetadata(document, context.source.size), targets };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const document = await load(context);
    const target = params.target ?? "globals";
    if (target === "globals") return pageOrThrow(GLOBAL_COLUMNS, globalRows(document), document.globals.length, params);
    if (target === "opcodes") return pageOrThrow(OPCODE_COLUMNS, opcodeRows(document), document.opcodes.length, params);
    if (target === "entries" && document.archiveEntries) {
      return pageOrThrow(ENTRY_COLUMNS, entryRows(document), document.archiveEntries.length, params);
    }
    throw new AgentError("target-not-found", `Target not found: "${target}".`, { pluginId: PLUGIN_ID });
  },
};

export default pickleInspectorExtractor;

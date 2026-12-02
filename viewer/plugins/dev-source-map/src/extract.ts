import {
  AgentError,
  HARD_READ_MAX_BYTES,
  ViewerError,
  abortError,
  isViewerAbortError,
  markdownDocumentHeader,
  paginateLines,
  parsePositionCursor,
  renderMarkdownTablePage,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import { MAX_SOURCE_MAP_BYTES, displaySourcePath, parseSourceMap, type SourceMapDocument } from "./parser";

const PLUGIN_ID = "dev-source-map-viewer";
const MAX_SOURCE_TARGETS = 500;
const encoder = new TextEncoder();

function mapError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  if (error instanceof ViewerError) {
    const code = error.code === "resource-limit" ? "resource-limit" : "invalid-file";
    throw new AgentError(code, error.message, { pluginId: PLUGIN_ID, cause: error });
  }
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "Failed to parse source map.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

async function loadDocument(context: ExtractContext): Promise<SourceMapDocument> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > MAX_SOURCE_MAP_BYTES || context.file.size > MAX_SOURCE_MAP_BYTES) {
    throw new AgentError("resource-limit", "The source map file exceeds the 128 MiB limit.", { pluginId: PLUGIN_ID });
  }
  try {
    return await parseSourceMap(context.file, context.signal);
  } catch (error) {
    mapError(error);
  }
}

function buildOverviewLines(fileName: string, doc: SourceMapDocument): string[] {
  const embeddedCount = doc.sources.filter((source) => source.content !== null).length;
  const ignoredCount = doc.sources.filter((source) => source.ignored).length;
  const fields: Record<string, string> = {
    Version: "3",
    ...(doc.file ? { "Generated File": doc.file } : {}),
    Sources: `${doc.sources.length} (${embeddedCount} embedded, ${ignoredCount} ignored)`,
    Names: String(doc.names.length),
    Mappings: String(doc.mappings.length),
    "Generated Lines": String(doc.generatedLines),
    ...(doc.sections > 0 ? { Sections: String(doc.sections) } : {}),
  };
  const lines = markdownDocumentHeader(doc.file ?? fileName, fields).split("\n");
  if (doc.warnings.length > 0) {
    lines.push("", "## Warnings", "", ...doc.warnings.map((warning) => `- ${warning}`));
  }
  if (doc.sources.length > 0) {
    lines.push("", "## Sources", "");
    const limit = Math.min(doc.sources.length, 100);
    for (let i = 0; i < limit; i += 1) {
      const source = doc.sources[i];
      const flags = [
        source.content !== null ? `${encoder.encode(source.content).byteLength} bytes` : "no embedded content",
        ...(source.ignored ? ["ignored"] : []),
      ];
      lines.push(`- \`source:${i}\` ${displaySourcePath(source.path)} (${flags.join(", ")})`);
    }
    if (doc.sources.length > limit) {
      lines.push(`- … ${doc.sources.length - limit} more sources (read \`sources\` target for full list)`);
    }
  }
  return lines;
}

function readFilteredLines(
  lines: readonly string[],
  params: ReadParams,
  maxBytes: number,
  contentType: ReadResult["contentType"],
): ReadResult {
  const needle = params.filter?.trim().toLowerCase();
  const filtered = needle ? lines.filter((line) => line.toLowerCase().includes(needle)) : lines;
  const page = paginateLines(filtered, params.cursor, maxBytes, PLUGIN_ID);
  return {
    content: page.content,
    contentType,
    ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    truncated: page.truncated,
    ...(needle ? { filterApplied: true } : {}),
  };
}

const devSourceMapExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const doc = await loadDocument(context);
    const embeddedSourceCount = doc.sources.filter((source) => source.content !== null).length;
    const targetsTruncated = doc.sources.length > MAX_SOURCE_TARGETS;
    const targets: TargetEntry[] = [
      { id: "overview", title: "Source Map Overview", kind: "summary" },
      { id: "sources", title: "Sources List", kind: "table", size: doc.sources.length },
      { id: "mappings", title: "Decoded Mappings", kind: "table", size: doc.mappings.length },
      ...doc.sources.slice(0, MAX_SOURCE_TARGETS).map((source, index) => ({
        id: `source:${index}`,
        title: displaySourcePath(source.path),
        kind: "source",
        ...(source.content !== null ? { size: encoder.encode(source.content).byteLength } : {}),
      })),
    ];

    return {
      metadata: {
        version: 3,
        file: doc.file ?? null,
        sizeBytes: context.source.size,
        sourceCount: doc.sources.length,
        embeddedSourceCount,
        nameCount: doc.names.length,
        mappingCount: doc.mappings.length,
        generatedLines: doc.generatedLines,
        sections: doc.sections,
        warningCount: doc.warnings.length,
      },
      targets,
      ...(targetsTruncated ? { targetsTruncated: true } : {}),
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const doc = await loadDocument(context);
    const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
    const target = params.target ?? "overview";

    if (target === "overview") {
      return readFilteredLines(buildOverviewLines(context.source.name, doc), params, maxBytes, "markdown");
    }

    if (target === "sources") {
      const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
      if (start > doc.sources.length) {
        throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
      }
      const needle = params.filter?.trim().toLowerCase();
      function* rows() {
        for (let i = start; i < doc.sources.length; i += 1) {
          const source = doc.sources[i];
          const row = [
            String(i),
            source.path,
            source.content !== null ? "Yes" : "No",
            source.content !== null ? String(encoder.encode(source.content).byteLength) : "0",
            source.ignored ? "Yes" : "No",
          ];
          yield needle && !row.some((cell) => cell.toLowerCase().includes(needle)) ? null : row;
        }
      }
      const result = renderMarkdownTablePage({
        columns: ["Index", "Path", "Embedded", "Bytes", "Ignored"],
        rows: rows(),
        start,
        maxBytes,
        cursorPrefix: "row:",
      });
      return { ...result, ...(needle ? { filterApplied: true } : {}) };
    }

    if (target === "mappings") {
      const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
      if (start > doc.mappings.length) {
        throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
      }
      const needle = params.filter?.trim().toLowerCase();
      function* rows() {
        for (let i = start; i < doc.mappings.length; i += 1) {
          const mapping = doc.mappings[i];
          const sourcePath = mapping.sourceIndex !== undefined ? displaySourcePath(doc.sources[mapping.sourceIndex].path) : "";
          const name = mapping.nameIndex !== undefined ? doc.names[mapping.nameIndex] : "";
          const row = [
            `${mapping.generatedLine + 1}:${mapping.generatedColumn + 1}`,
            sourcePath,
            mapping.originalLine !== undefined && mapping.originalColumn !== undefined
              ? `${mapping.originalLine + 1}:${mapping.originalColumn + 1}`
              : "",
            name,
          ];
          yield needle && !row.some((cell) => cell.toLowerCase().includes(needle)) ? null : row;
        }
      }
      const result = renderMarkdownTablePage({
        columns: ["Generated (L:C)", "Source", "Original (L:C)", "Name"],
        rows: rows(),
        start,
        maxBytes,
        cursorPrefix: "row:",
      });
      return { ...result, ...(needle ? { filterApplied: true } : {}) };
    }

    const sourceMatch = /^source:(\d+)$/.exec(target);
    if (sourceMatch) {
      const index = Number(sourceMatch[1]);
      if (!Number.isSafeInteger(index) || index < 0 || index >= doc.sources.length) {
        throw new AgentError("target-not-found", `Source index out of range: "${target}".`, { pluginId: PLUGIN_ID });
      }
      const source = doc.sources[index];
      if (source.content === null) {
        return readFilteredLines(
          [`No embedded sourcesContent available for ${source.path} (source:${index}).`],
          params,
          maxBytes,
          "text",
        );
      }
      return readFilteredLines(source.content.split(/\r?\n/), params, maxBytes, "text");
    }

    throw new AgentError("target-not-found", `Source map target not found: "${target}".`, { pluginId: PLUGIN_ID });
  },
};

export default devSourceMapExtractor;

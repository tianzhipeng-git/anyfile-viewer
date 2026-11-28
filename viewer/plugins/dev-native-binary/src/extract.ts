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
import type { BinarySliceReport, NativeBinaryReport } from "./model";
import { parseNativeBinary } from "./parser";

const PLUGIN_ID = "dev-native-binary-viewer";

function mapError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  if (error instanceof ViewerError) {
    const code = error.code === "resource-limit" ? "resource-limit" : "invalid-file";
    throw new AgentError(code, error.message, { pluginId: PLUGIN_ID, cause: error });
  }
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "Failed to parse native binary.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

async function loadReport(context: ExtractContext): Promise<NativeBinaryReport> {
  if (context.signal.aborted) throw abortError();
  try {
    return await parseNativeBinary(context.file, context.signal);
  } catch (error) {
    mapError(error);
  }
}

function sliceTargets(slice: BinarySliceReport, prefix: string, labelPrefix: string): TargetEntry[] {
  const targets: TargetEntry[] = [];
  if (prefix) {
    targets.push({ id: prefix, title: `${labelPrefix}Overview`, kind: "summary" });
  }
  const makeId = (name: string) => (prefix ? `${prefix}:${name}` : name);
  if (slice.sections.length > 0) {
    targets.push({ id: makeId("sections"), title: `${labelPrefix}Sections`, kind: "table", size: slice.sections.length });
  }
  if (slice.segments.length > 0) {
    targets.push({ id: makeId("segments"), title: `${labelPrefix}Segments`, kind: "table", size: slice.segments.length });
  }
  if (slice.dependencies.length > 0) {
    targets.push({ id: makeId("dependencies"), title: `${labelPrefix}Dependencies & Imports`, kind: "table", size: slice.dependencies.length });
  }
  if (slice.symbols.length > 0) {
    targets.push({ id: makeId("symbols"), title: `${labelPrefix}Symbols`, kind: "table", size: slice.symbols.length });
  }
  if (slice.members && slice.members.length > 0) {
    targets.push({ id: makeId("members"), title: `${labelPrefix}Archive Members`, kind: "table", size: slice.members.length });
  }
  return targets;
}

function buildSliceOverviewLines(slice: BinarySliceReport): string[] {
  const fields: Record<string, string> = {
    Architecture: slice.architecture,
    Kind: slice.kind,
    Endianness: slice.endianness,
    "Entry Point": slice.entryPoint,
    Sections: String(slice.sections.length),
    Segments: String(slice.segments.length),
    Dependencies: String(slice.dependencies.length),
    Symbols: slice.symbolsTruncated ? `${slice.symbols.length} / ${slice.totalSymbols} (truncated)` : String(slice.totalSymbols),
  };
  if (slice.members) {
    fields["Archive Members"] = slice.membersTruncated
      ? `${slice.members.length} / ${slice.totalMembers ?? slice.members.length} (truncated)`
      : String(slice.totalMembers ?? slice.members.length);
  }
  for (const row of slice.metadata) {
    if (!(row.key in fields)) fields[row.key] = row.value;
  }
  const lines = markdownDocumentHeader(slice.label, fields).split("\n");
  if (slice.notices.length > 0) {
    lines.push("", "## Notices", "", ...slice.notices.map((notice) => `- ${notice}`));
  }
  return lines;
}

function buildOverviewLines(report: NativeBinaryReport): string[] {
  if (report.slices.length === 1) {
    const lines = [
      `# ${report.format}: ${report.summary}`,
      "",
      `- **Format**: ${report.format}`,
      `- **File Size**: ${report.fileSize} bytes`,
      "",
      ...buildSliceOverviewLines(report.slices[0]).slice(1),
    ];
    return lines;
  }
  const fields: Record<string, string> = {
    Format: report.format,
    "File Size": `${report.fileSize} bytes`,
    Slices: String(report.slices.length),
    Architectures: report.slices.map((slice) => slice.architecture).join(", "),
  };
  const lines = markdownDocumentHeader(report.summary, fields).split("\n");
  for (let i = 0; i < report.slices.length; i += 1) {
    const slice = report.slices[i];
    lines.push(
      "",
      `## Slice ${i + 1}: ${slice.label}`,
      "",
      `- **Architecture**: ${slice.architecture}`,
      `- **Kind**: ${slice.kind}`,
      `- **Entry Point**: ${slice.entryPoint}`,
      `- **Sections**: ${slice.sections.length}, **Dependencies**: ${slice.dependencies.length}, **Symbols**: ${slice.totalSymbols}`,
    );
  }
  return lines;
}

function readFilteredLines(lines: readonly string[], params: ReadParams, maxBytes: number): ReadResult {
  const needle = params.filter?.trim().toLowerCase();
  const filtered = needle ? lines.filter((line) => line.toLowerCase().includes(needle)) : lines;
  const page = paginateLines(filtered, params.cursor, maxBytes, PLUGIN_ID);
  return {
    content: page.content,
    contentType: "markdown",
    ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    truncated: page.truncated,
    ...(needle ? { filterApplied: true } : {}),
  };
}

function readTable(
  columns: readonly string[],
  allRows: readonly (readonly string[])[],
  params: ReadParams,
  maxBytes: number,
): ReadResult {
  const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
  if (start > allRows.length) {
    throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
  }
  const needle = params.filter?.trim().toLowerCase();
  function* rowGen() {
    for (let i = start; i < allRows.length; i += 1) {
      const row = allRows[i];
      yield needle && !row.some((cell) => cell.toLowerCase().includes(needle)) ? null : row;
    }
  }
  const result = renderMarkdownTablePage({
    columns,
    rows: rowGen(),
    start,
    maxBytes,
    cursorPrefix: "row:",
  });
  return { ...result, ...(needle ? { filterApplied: true } : {}) };
}

function readSliceTable(slice: BinarySliceReport, tableKind: string, params: ReadParams, maxBytes: number): ReadResult {
  switch (tableKind) {
    case "sections":
      if (slice.sections.length === 0) break;
      return readTable(
        ["Index", "Name", "Type", "Flags", "Address", "Offset", "Size"],
        slice.sections.map((s) => [String(s.index), s.name, s.type, s.flags, s.address, s.offset, String(s.size)]),
        params,
        maxBytes,
      );
    case "segments":
      if (slice.segments.length === 0) break;
      return readTable(
        ["Name", "Flags", "Offset", "Virtual Address", "File Size", "Memory Size", "Detail"],
        slice.segments.map((s) => [s.name, s.flags, s.offset, s.virtualAddress, s.fileSize, s.memorySize, s.detail]),
        params,
        maxBytes,
      );
    case "dependencies":
      if (slice.dependencies.length === 0) break;
      return readTable(
        ["Kind", "Name", "Detail"],
        slice.dependencies.map((d) => [d.kind, d.name, d.detail]),
        params,
        maxBytes,
      );
    case "symbols":
      if (slice.symbols.length === 0) break;
      return readTable(
        ["Name", "Kind", "Binding", "Section", "Value", "Size"],
        slice.symbols.map((s) => [s.name, s.kind, s.binding, s.section, s.value, s.size ?? ""]),
        params,
        maxBytes,
      );
    case "members":
      if (!slice.members || slice.members.length === 0) break;
      return readTable(
        ["Index", "Name", "Kind", "Size", "Mode", "Modified", "Offset"],
        slice.members.map((m) => [String(m.index), m.name, m.kind, String(m.size), m.mode, m.mtime, String(m.offset)]),
        params,
        maxBytes,
      );
  }
  throw new AgentError("target-not-found", `Native binary target not found: "${params.target}".`, { pluginId: PLUGIN_ID });
}

const devNativeBinaryExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const report = await loadReport(context);
    const targets: TargetEntry[] = [{ id: "overview", title: "Binary Overview", kind: "summary" }];
    if (report.slices.length === 1) {
      targets.push(...sliceTargets(report.slices[0], "", ""));
    } else {
      for (let i = 0; i < report.slices.length; i += 1) {
        const slice = report.slices[i];
        targets.push(...sliceTargets(slice, `slice:${i + 1}`, `Slice ${i + 1} (${slice.architecture}) `));
      }
    }

    return {
      metadata: {
        format: report.format,
        fileSize: report.fileSize,
        summary: report.summary,
        sliceCount: report.slices.length,
        architectures: report.slices.map((slice) => slice.architecture),
        totalSections: report.slices.reduce((sum, slice) => sum + slice.sections.length, 0),
        totalDependencies: report.slices.reduce((sum, slice) => sum + slice.dependencies.length, 0),
        totalSymbols: report.slices.reduce((sum, slice) => sum + slice.totalSymbols, 0),
      },
      targets,
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const report = await loadReport(context);
    const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
    const target = params.target ?? "overview";

    if (target === "overview") {
      return readFilteredLines(buildOverviewLines(report), params, maxBytes);
    }

    const sliceMatch = /^slice:([1-9]\d*)(?::([a-z]+))?$/.exec(target);
    if (sliceMatch) {
      const index = Number(sliceMatch[1]) - 1;
      const slice = report.slices[index];
      if (!slice) {
        throw new AgentError("target-not-found", `Binary slice not found: "${target}".`, { pluginId: PLUGIN_ID });
      }
      if (!sliceMatch[2]) {
        return readFilteredLines(buildSliceOverviewLines(slice), params, maxBytes);
      }
      return readSliceTable(slice, sliceMatch[2], params, maxBytes);
    }

    if (report.slices.length === 1) {
      return readSliceTable(report.slices[0], target, params, maxBytes);
    }

    throw new AgentError("target-not-found", `Native binary target not found: "${target}".`, { pluginId: PLUGIN_ID });
  },
};

export default devNativeBinaryExtractor;

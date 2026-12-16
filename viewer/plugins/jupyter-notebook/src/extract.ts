import {
  AgentError,
  abortError,
  isViewerAbortError,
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

import { readNotebook } from "./load";
import type { NotebookCell, NotebookDocument } from "./parser";

const PLUGIN_ID = "jupyter-notebook";
const MAX_CELL_TARGETS = 200;
const MAX_CELL_SOURCE_BYTES = 64 * 1024;
const CELL_COLUMNS = ["#", "Type", "In", "Lines", "Outputs", "Preview"];

async function load(context: ExtractContext): Promise<NotebookDocument> {
  if (context.signal.aborted) throw abortError();
  try {
    return await readNotebook(context.file, context.signal);
  } catch (error) {
    if (isViewerAbortError(error)) throw error;
    if (error instanceof AgentError) throw error;
    const code = (error as { code?: unknown })?.code === "resource-limit" ? "resource-limit" : "invalid-file";
    throw new AgentError(code, code === "resource-limit"
      ? "The notebook exceeds the 128 MiB limit."
      : "The file is damaged or is not a valid Jupyter notebook.", { pluginId: PLUGIN_ID, cause: error });
  }
}

function preview(source: string): string {
  const line = source.split(/\r?\n/).find((value) => value.trim().length > 0) ?? "";
  return line.trim().slice(0, 80);
}

function cellRow(cell: NotebookCell): string[] {
  return [
    String(cell.index + 1),
    cell.cellType,
    cell.executionCount === null ? "" : String(cell.executionCount),
    String(cell.source.split(/\r?\n/).length),
    String(cell.outputs.length),
    preview(cell.source),
  ];
}

function readCells(cells: readonly NotebookCell[], params: ReadParams): ReadResult {
  const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
  if (start > cells.length) {
    throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
  }
  const needle = params.filter?.trim().toLowerCase();
  const result = renderMarkdownTablePage({
    columns: CELL_COLUMNS,
    rows: cells.slice(start).map((cell) => {
      const row = cellRow(cell);
      return !needle || row.some((value) => value.toLowerCase().includes(needle)) ? row : null;
    }),
    start,
    maxBytes: params.maxBytes,
    cursorPrefix: "row:",
  });
  return needle ? { ...result, filterApplied: true } : result;
}

function capSource(source: string): string[] {
  if (source.length <= MAX_CELL_SOURCE_BYTES) return source.split(/\r?\n/);
  return [...source.slice(0, MAX_CELL_SOURCE_BYTES).split(/\r?\n/), `… (source truncated to ${MAX_CELL_SOURCE_BYTES} characters)`];
}

function cellDetail(cell: NotebookCell): string[] {
  const lines: string[] = [
    `# Cell ${cell.index + 1} (${cell.cellType})`,
    "",
    ...(cell.executionCount !== null ? [`- **Execution count**: ${cell.executionCount}`] : []),
    `- **Outputs**: ${cell.outputs.length}`,
    "",
    "## Source",
    "~~~~",
    ...capSource(cell.source),
    "~~~~",
  ];
  for (const [index, output] of cell.outputs.entries()) {
    lines.push("", `## Output ${index + 1} (${output.kind})`);
    if (output.kind === "stream") {
      lines.push(`- **Stream**: ${output.name}`, "~~~~", ...output.text.split(/\r?\n/), "~~~~");
    } else if (output.kind === "result") {
      if (output.mimeTypes.length) lines.push(`- **MIME types**: ${output.mimeTypes.join(", ")}`);
      if (output.text) lines.push("~~~~", ...output.text.split(/\r?\n/), "~~~~");
      for (const image of output.images) lines.push(`- ${image.placeholder}`);
    } else if (output.kind === "error") {
      lines.push(`- **Error**: ${output.name}: ${output.value}`);
      if (output.traceback) lines.push("~~~~", ...output.traceback.split(/\r?\n/), "~~~~");
    } else {
      lines.push(`- **Unsupported output**: ${output.type}`);
    }
  }
  return lines;
}

const notebookExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const document = await load(context);
    const counts = { code: 0, markdown: 0, raw: 0, unknown: 0 };
    let outputs = 0;
    let images = 0;
    for (const cell of document.cells) {
      counts[cell.cellType] += 1;
      outputs += cell.outputs.length;
      for (const output of cell.outputs) {
        if (output.kind === "result") images += output.images.length;
      }
    }
    const targets: TargetEntry[] = [
      { id: "cells", title: "Notebook cells", kind: "table", size: document.cells.length },
    ];
    for (const cell of document.cells.slice(0, MAX_CELL_TARGETS)) {
      targets.push({
        id: `cell:${cell.index + 1}`,
        title: `${cell.index + 1}. ${cell.cellType} — ${preview(cell.source).slice(0, 120) || "(empty)"}`,
        kind: "cell",
        size: cell.source.length,
      });
    }
    return {
      metadata: {
        nbformat: document.nbformat,
        nbformatMinor: document.nbformatMinor,
        kernel: document.kernelName,
        language: document.language ?? document.kernelLanguage,
        cellCount: document.cells.length,
        codeCellCount: counts.code,
        markdownCellCount: counts.markdown,
        rawCellCount: counts.raw,
        outputCount: outputs,
        imageCount: images,
        sizeBytes: context.source.size,
      },
      targets,
      ...(document.cells.length > MAX_CELL_TARGETS ? { targetsTruncated: true } : {}),
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const document = await load(context);
    const target = params.target ?? "cells";
    if (target === "cells") return readCells(document.cells, params);
    const match = /^cell:(\d+)$/.exec(target);
    const index = match ? Number(match[1]) - 1 : -1;
    const cell = document.cells[index];
    if (!cell) throw new AgentError("target-not-found", `Notebook target not found: "${target}".`, { pluginId: PLUGIN_ID });
    let lines = cellDetail(cell);
    const needle = params.filter?.trim().toLowerCase();
    if (needle) lines = lines.filter((line) => line.toLowerCase().includes(needle));
    const page = paginateLines(lines, params.cursor, params.maxBytes, PLUGIN_ID);
    return {
      content: page.content,
      contentType: "markdown",
      truncated: page.truncated,
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      ...(needle ? { filterApplied: true } : {}),
    };
  },
};

export default notebookExtractor;

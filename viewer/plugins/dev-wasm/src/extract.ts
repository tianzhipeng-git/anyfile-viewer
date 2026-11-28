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
import { parseWasm, type WasmModule, type WasmType } from "./parser";

const PLUGIN_ID = "dev-wasm-viewer";

function mapError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  if (error instanceof ViewerError) {
    const code = error.code === "resource-limit" ? "resource-limit" : "invalid-file";
    throw new AgentError(code, error.message, { pluginId: PLUGIN_ID, cause: error });
  }
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "Failed to parse WebAssembly module.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

async function loadModule(context: ExtractContext): Promise<WasmModule> {
  if (context.signal.aborted) throw abortError();
  try {
    return await parseWasm(context.file, context.signal);
  } catch (error) {
    mapError(error);
  }
}

function formatSignature(type: WasmType | undefined): string {
  if (!type) return "() -> ()";
  return `(${type.params.join(", ")}) -> (${type.results.join(", ")})`;
}

function buildOverviewLines(fileName: string, sizeBytes: number, mod: WasmModule): string[] {
  const fields: Record<string, string> = {
    Version: String(mod.version),
    "File Size": `${sizeBytes} bytes`,
    Sections: String(mod.sections.length),
    Types: String(mod.types.length),
    Imports: String(mod.imports.length),
    Exports: String(mod.exports.length),
    "Defined Functions": String(mod.functions.length),
    Memories: mod.memories.length > 0 ? mod.memories.join(", ") : "0",
    Tables: mod.tables.length > 0 ? mod.tables.join(", ") : "0",
    "Custom Sections": String(mod.customSections.length),
    ...(mod.startFunction !== undefined ? { "Start Function": `#${mod.startFunction}` } : {}),
  };
  const lines = markdownDocumentHeader(fileName, fields).split("\n");
  if (mod.exports.length > 0) {
    lines.push("", "## Exports", "");
    for (const exp of mod.exports.slice(0, 50)) {
      lines.push(`- \`${exp.name}\` (${exp.kind} #${exp.index})`);
    }
  }
  if (mod.imports.length > 0) {
    lines.push("", "## Imports", "");
    for (const imp of mod.imports.slice(0, 50)) {
      const sig = imp.typeIndex !== undefined ? formatSignature(mod.types[imp.typeIndex]) : imp.detail;
      lines.push(`- \`${imp.module}.${imp.name}\` (${imp.kind}: ${sig})`);
    }
  }
  if (mod.customSections.length > 0) {
    lines.push("", "## Custom Sections", "");
    for (const custom of mod.customSections) {
      lines.push(`- \`${custom.name}\` (${custom.size} bytes)`);
    }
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
  function* rows() {
    for (let i = start; i < allRows.length; i += 1) {
      const row = allRows[i];
      yield needle && !row.some((cell) => cell.toLowerCase().includes(needle)) ? null : row;
    }
  }
  const result = renderMarkdownTablePage({
    columns,
    rows: rows(),
    start,
    maxBytes,
    cursorPrefix: "row:",
  });
  return { ...result, ...(needle ? { filterApplied: true } : {}) };
}

const devWasmExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const mod = await loadModule(context);
    const targets: TargetEntry[] = [
      { id: "overview", title: "WASM Module Overview", kind: "summary" },
      { id: "sections", title: "Sections", kind: "table", size: mod.sections.length },
      ...(mod.types.length > 0 ? [{ id: "types", title: "Function Types", kind: "table", size: mod.types.length }] : []),
      ...(mod.imports.length > 0 ? [{ id: "imports", title: "Imports", kind: "table", size: mod.imports.length }] : []),
      ...(mod.exports.length > 0 ? [{ id: "exports", title: "Exports", kind: "table", size: mod.exports.length }] : []),
      ...(mod.functions.length > 0 ? [{ id: "functions", title: "Defined Functions", kind: "table", size: mod.functions.length }] : []),
      ...(mod.customSections.length > 0 ? [{ id: "custom-sections", title: "Custom Sections", kind: "table", size: mod.customSections.length }] : []),
    ];

    return {
      metadata: {
        version: mod.version,
        sizeBytes: context.source.size,
        sectionCount: mod.sections.length,
        typeCount: mod.types.length,
        importCount: mod.imports.length,
        exportCount: mod.exports.length,
        functionCount: mod.functions.length,
        memoryCount: mod.memories.length,
        tableCount: mod.tables.length,
        customSectionCount: mod.customSections.length,
        startFunction: mod.startFunction ?? null,
      },
      targets,
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const mod = await loadModule(context);
    const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
    const target = params.target ?? "overview";

    if (target === "overview") {
      return readFilteredLines(buildOverviewLines(context.source.name, context.source.size, mod), params, maxBytes);
    }

    if (target === "sections") {
      return readTable(
        ["#", "ID", "Name", "Size (bytes)", "Entries"],
        mod.sections.map((section, index) => [
          String(index),
          String(section.id),
          section.name,
          String(section.size),
          section.count !== undefined ? String(section.count) : "",
        ]),
        params,
        maxBytes,
      );
    }

    if (target === "types" && mod.types.length > 0) {
      return readTable(
        ["Index", "Signature"],
        mod.types.map((type, index) => [String(index), formatSignature(type)]),
        params,
        maxBytes,
      );
    }

    if (target === "imports" && mod.imports.length > 0) {
      return readTable(
        ["Index", "Module", "Name", "Kind", "Detail"],
        mod.imports.map((imp, index) => [
          String(index),
          imp.module,
          imp.name,
          imp.kind,
          imp.typeIndex !== undefined ? formatSignature(mod.types[imp.typeIndex]) : imp.detail,
        ]),
        params,
        maxBytes,
      );
    }

    if (target === "exports" && mod.exports.length > 0) {
      return readTable(
        ["Name", "Kind", "Index"],
        mod.exports.map((exp) => [exp.name, exp.kind, String(exp.index)]),
        params,
        maxBytes,
      );
    }

    if (target === "functions" && mod.functions.length > 0) {
      const importedFunctions = mod.imports.filter((imp) => imp.kind === "function").length;
      return readTable(
        ["Function Index", "Type Index", "Signature", "Body Size (bytes)"],
        mod.functions.map((fn, index) => [
          String(importedFunctions + index),
          String(fn.typeIndex),
          formatSignature(mod.types[fn.typeIndex]),
          String(fn.bodySize),
        ]),
        params,
        maxBytes,
      );
    }

    if (target === "custom-sections" && mod.customSections.length > 0) {
      return readTable(
        ["Name", "Payload Size (bytes)"],
        mod.customSections.map((custom) => [custom.name, String(custom.size)]),
        params,
        maxBytes,
      );
    }

    throw new AgentError("target-not-found", `WASM target not found: "${target}".`, { pluginId: PLUGIN_ID });
  },
};

export default devWasmExtractor;

import jpeg from "jpeg-js";
import {
  AgentError,
  abortError,
  downscaleRgba,
  isViewerAbortError,
  paginateLines,
  parsePositionCursor,
  renderMarkdownTablePage,
  type ExtractContext,
  type ExtractedEntryFile,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type RgbaImage,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import { decodePng } from "@anyfile/viewer-rendering/png-decode";

import { decodeNotebookImage, MAX_SINGLE_IMAGE_BYTES } from "./images";
import { readNotebook } from "./load";
import type { NotebookCell, NotebookDocument, NotebookImage } from "./parser";

const PLUGIN_ID = "jupyter-notebook";
const MAX_CELL_TARGETS = 200;
const MAX_IMAGE_TARGETS = 100;
const MAX_CELL_SOURCE_BYTES = 64 * 1024;
const MAX_RENDER_PIXELS = 64_000_000;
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

function imageDetail(image: NotebookImage): string[] {
  const lines = [
    `# Embedded Image ${image.index} (${image.label})`,
    "",
    `- **Target**: \`image:${image.index}\``,
    `- **Filename**: \`${image.filename}\``,
    `- **Cell**: \`cell:${image.cellIndex + 1}\` (output ${image.outputIndex + 1})`,
    `- **MIME type**: ${image.mimeType}`,
    `- **Estimated size**: ${image.byteLength} bytes`,
    `- **Extract via**: \`--entry image:${image.index}\``,
  ];
  if (isRenderableRaster(image)) {
    lines.push(`- **Render natively via**: \`render --target image:${image.index}\``);
  }
  return lines;
}

function isRenderableRaster(image: NotebookImage): boolean {
  return image.mimeType === "image/png" || image.mimeType === "image/jpeg";
}

function resolveImageEntry(images: readonly NotebookImage[], entry: string): NotebookImage | undefined {
  const trimmed = entry.trim();
  const normalized = trimmed.startsWith("entry:") ? trimmed.slice("entry:".length) : trimmed;
  const match = /^image:([1-9]\d*)$/.exec(normalized);
  if (match) return images[Number(match[1]) - 1];
  const lower = normalized.toLowerCase();
  return images.find((image) => image.filename.toLowerCase() === lower);
}

function pngDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (
    bytes.byteLength < 24 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return undefined;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function decodeRasterImage(image: NotebookImage, bytes: Uint8Array): RgbaImage {
  let width: number;
  let height: number;
  let data: Uint8ClampedArray;

  if (image.mimeType === "image/png") {
    const size = pngDimensions(bytes);
    if (!size || size.width < 1 || size.height < 1) {
      throw new AgentError("invalid-file", `Embedded PNG image:${image.index} is invalid.`, { pluginId: PLUGIN_ID });
    }
    if (size.width * size.height > MAX_RENDER_PIXELS) {
      throw new AgentError("resource-limit", `Embedded PNG image:${image.index} exceeds the pixel limit.`, {
        pluginId: PLUGIN_ID,
      });
    }
    try {
      const decoded = decodePng(bytes);
      width = decoded.width;
      height = decoded.height;
      data = decoded.rgba;
    } catch (error) {
      throw new AgentError("invalid-file", `Embedded PNG image:${image.index} could not be decoded.`, {
        pluginId: PLUGIN_ID,
        cause: error,
      });
    }
  } else if (image.mimeType === "image/jpeg") {
    try {
      const decoded = jpeg.decode(bytes, {
        useTArray: true,
        formatAsRGBA: true,
        maxResolutionInMP: MAX_RENDER_PIXELS / 1_000_000,
        maxMemoryUsageInMB: 256,
      });
      width = decoded.width;
      height = decoded.height;
      data = new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength);
    } catch (error) {
      throw new AgentError("invalid-file", `Embedded JPEG image:${image.index} could not be decoded.`, {
        pluginId: PLUGIN_ID,
        cause: error,
      });
    }
  } else {
    throw new AgentError(
      "unsupported-capability",
      `Embedded image:${image.index} (${image.mimeType}) cannot be rasterized natively in Node; use --entry to inspect or render via Chromium.`,
      { pluginId: PLUGIN_ID },
    );
  }

  if (width < 1 || height < 1 || width * height > MAX_RENDER_PIXELS) {
    throw new AgentError("resource-limit", `Embedded image:${image.index} exceeds the pixel limit.`, {
      pluginId: PLUGIN_ID,
    });
  }
  return { width, height, data };
}

const notebookExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const document = await load(context);
    const counts = { code: 0, markdown: 0, raw: 0, unknown: 0 };
    let outputs = 0;
    for (const cell of document.cells) {
      counts[cell.cellType] += 1;
      outputs += cell.outputs.length;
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
    for (const image of document.images.slice(0, MAX_IMAGE_TARGETS)) {
      targets.push({
        id: `image:${image.index}`,
        title: `${image.filename} (cell ${image.cellIndex + 1}, ${image.label})`,
        kind: "entry",
        size: image.byteLength,
      });
    }
    const truncated = document.cells.length > MAX_CELL_TARGETS || document.images.length > MAX_IMAGE_TARGETS;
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
        imageCount: document.images.length,
        sizeBytes: context.source.size,
      },
      targets,
      ...(truncated ? { targetsTruncated: true } : {}),
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const document = await load(context);
    const target = params.target ?? "cells";
    if (target === "cells") return readCells(document.cells, params);

    let lines: string[];
    const cellMatch = /^cell:(\d+)$/.exec(target);
    if (cellMatch) {
      const cell = document.cells[Number(cellMatch[1]) - 1];
      if (!cell) throw new AgentError("target-not-found", `Notebook target not found: "${target}".`, { pluginId: PLUGIN_ID });
      lines = cellDetail(cell);
    } else {
      const image = resolveImageEntry(document.images, target);
      if (!image) throw new AgentError("target-not-found", `Notebook target not found: "${target}".`, { pluginId: PLUGIN_ID });
      lines = imageDetail(image);
    }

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

  async openEntry(
    context: ExtractContext,
    params: { readonly entry: string; readonly maxBytes: number },
  ): Promise<ExtractedEntryFile> {
    const document = await load(context);
    const image = resolveImageEntry(document.images, params.entry);
    if (!image) {
      throw new AgentError("target-not-found", `Notebook embedded image not found: "${params.entry}".`, {
        pluginId: PLUGIN_ID,
      });
    }
    const decoded = decodeNotebookImage(image, params.maxBytes);
    if (!decoded.ok) {
      if (decoded.reason === "too-large") {
        throw new AgentError(
          "resource-limit",
          `Notebook embedded image "${image.filename}" exceeds the ${params.maxBytes} byte extraction limit.`,
          { pluginId: PLUGIN_ID },
        );
      }
      throw new AgentError(
        "invalid-file",
        `Notebook embedded image "${image.filename}" could not be decoded safely.`,
        { pluginId: PLUGIN_ID },
      );
    }
    return {
      name: image.filename,
      bytes: decoded.bytes,
      mimeType: decoded.mimeType,
    };
  },

  async renderImage(
    context: ExtractContext,
    params: { readonly target?: string; readonly maxDimension: number },
  ): Promise<RgbaImage> {
    if (!Number.isFinite(params.maxDimension) || params.maxDimension < 1) {
      throw new AgentError(
        "invalid-argument",
        `maxDimension must be a positive number, received ${params.maxDimension}.`,
        { pluginId: PLUGIN_ID },
      );
    }
    const document = await load(context);
    const target = params.target;
    let image: NotebookImage | undefined;

    if (!target || target === "cells") {
      image = document.images.find(isRenderableRaster);
      if (!image) {
        throw new AgentError(
          "unsupported-capability",
          "This notebook has no embedded PNG or JPEG output images to render natively.",
          { pluginId: PLUGIN_ID },
        );
      }
    } else {
      const cellMatch = /^cell:(\d+)$/.exec(target);
      if (cellMatch) {
        const cell = document.cells[Number(cellMatch[1]) - 1];
        if (!cell) {
          throw new AgentError("target-not-found", `Notebook render target not found: "${target}".`, {
            pluginId: PLUGIN_ID,
          });
        }
        image = document.images.find((candidate) => candidate.cellIndex === cell.index && isRenderableRaster(candidate));
        if (!image) {
          throw new AgentError(
            "unsupported-capability",
            `Cell ${cell.index + 1} has no embedded PNG or JPEG output images to render natively.`,
            { pluginId: PLUGIN_ID },
          );
        }
      } else {
        image = resolveImageEntry(document.images, target);
        if (!image) {
          throw new AgentError("target-not-found", `Notebook render target not found: "${target}".`, {
            pluginId: PLUGIN_ID,
          });
        }
        if (!isRenderableRaster(image)) {
          throw new AgentError(
            "unsupported-capability",
            `Target "${target}" (${image.mimeType}) cannot be rasterized natively in Node; use --entry to inspect or render via Chromium.`,
            { pluginId: PLUGIN_ID },
          );
        }
      }
    }

    const decoded = decodeNotebookImage(image, MAX_SINGLE_IMAGE_BYTES);
    if (!decoded.ok) {
      if (decoded.reason === "too-large") {
        throw new AgentError("resource-limit", `Embedded image:${image.index} exceeds the 16 MiB limit.`, {
          pluginId: PLUGIN_ID,
        });
      }
      throw new AgentError("invalid-file", `Embedded image:${image.index} could not be decoded.`, {
        pluginId: PLUGIN_ID,
      });
    }

    const rgba = decodeRasterImage(image, decoded.bytes);
    return downscaleRgba(rgba, params.maxDimension, PLUGIN_ID);
  },
};

export default notebookExtractor;

import { BlobReader, Uint8ArrayWriter, ZipReader, type Entry, type FileEntry } from "@zip.js/zip.js/lib/zip-core-custom.js";
import jpeg from "jpeg-js";
import webp from "webp-wasm";
import {
  AgentError,
  HARD_READ_MAX_BYTES,
  abortError,
  downscaleRgba,
  isViewerAbortError,
  paginateLines,
  type ExtractContext,
  type InspectPayload,
  type JsonValue,
  type ReadParams,
  type ReadResult,
  type RgbaImage,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import { decodePng } from "@anyfile/viewer-rendering/png-decode";

import { inspectPxd, isPxdPreviewName } from "./inspect";
import { countPxdLayers, parsePxdMetadata, type PxdDocumentMetadata, type PxdLayerNode } from "./metadata";

const PLUGIN_ID = "pixelmator-pxd";
const MAX_ENTRIES = 10_000;
const MAX_DIRECTORY_BYTES = 2 * 1024 * 1024;
const MAX_METADATA_BYTES = 16 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 64 * 1024 * 1024;
const MAX_RENDER_PIXELS = 64_000_000;
const SQLITE_HEADER = "SQLite format 3\0";

interface LoadedPxd {
  readonly metadata: PxdDocumentMetadata;
  readonly counts: { readonly total: number; readonly visible: number };
  readonly previewEntry: string;
  readonly previewFormat: string;
  readonly previewBytes: number;
}

function previewFormatOf(name: string): string {
  return name.slice(name.lastIndexOf(".") + 1).toUpperCase().replace("JPG", "JPEG");
}

function fileEntry(entries: readonly Entry[], name: string): FileEntry | undefined {
  const entry = entries.find((candidate) => candidate.filename === name);
  return entry && !entry.directory ? (entry as FileEntry) : undefined;
}

function mapError(error: unknown): never {
  if (error instanceof AgentError || isViewerAbortError(error)) throw error;
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "The file is not a valid Pixelmator Pro document.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

async function openPxdArchive<T>(
  context: ExtractContext,
  run: (metadata: FileEntry, preview: FileEntry) => Promise<T>,
): Promise<T> {
  if (context.signal.aborted) throw abortError();
  const inspection = await inspectPxd(context.file, context.signal, { maxDirectoryBytes: MAX_DIRECTORY_BYTES });
  if (inspection?.limitExceeded) {
    throw new AgentError("resource-limit", "The Pixelmator document exceeds safety limits.", { pluginId: PLUGIN_ID });
  }
  if (!inspection?.hasMetadata || !inspection.previewName) {
    throw new AgentError("invalid-file", "The file is not a valid Pixelmator Pro document with an embedded preview.", {
      pluginId: PLUGIN_ID,
    });
  }

  const zipReader = new ZipReader(new BlobReader(context.file), {
    useWebWorkers: false,
    useCompressionStream: false,
  });
  try {
    const entries = await zipReader.getEntries();
    if (context.signal.aborted) throw abortError();
    if (entries.length > MAX_ENTRIES) {
      throw new AgentError("resource-limit", "The Pixelmator document exceeds the ZIP entry limit.", {
        pluginId: PLUGIN_ID,
      });
    }
    const metadata = fileEntry(entries, "metadata.info");
    const previewCandidate = entries.find((entry) => isPxdPreviewName(entry.filename));
    const preview = previewCandidate && !previewCandidate.directory ? (previewCandidate as FileEntry) : undefined;
    if (!metadata || !preview) {
      throw new AgentError("invalid-file", "The file is not a valid Pixelmator Pro document with an embedded preview.", {
        pluginId: PLUGIN_ID,
      });
    }
    if (metadata.encrypted || preview.encrypted) {
      throw new AgentError("encrypted-file", "Password-protected Pixelmator documents are not supported.", {
        pluginId: PLUGIN_ID,
      });
    }
    if (metadata.uncompressedSize > MAX_METADATA_BYTES || preview.uncompressedSize > MAX_PREVIEW_BYTES) {
      throw new AgentError("resource-limit", "The Pixelmator document exceeds safety size limits.", {
        pluginId: PLUGIN_ID,
      });
    }
    const result = await run(metadata, preview);
    if (context.signal.aborted) throw abortError();
    return result;
  } catch (error) {
    if (context.signal.aborted) throw abortError();
    return mapError(error);
  } finally {
    await zipReader.close().catch(() => undefined);
  }
}

async function readMetadataBytes(metadata: FileEntry, signal: AbortSignal): Promise<Uint8Array> {
  const bytes = await metadata.getData(new Uint8ArrayWriter(), { signal });
  if (bytes.byteLength < SQLITE_HEADER.length) {
    throw new AgentError("invalid-file", "Pixelmator metadata.info is truncated.", { pluginId: PLUGIN_ID });
  }
  const magic = new TextDecoder("ascii").decode(bytes.subarray(0, SQLITE_HEADER.length));
  if (magic !== SQLITE_HEADER) {
    throw new AgentError("invalid-file", "Pixelmator metadata.info does not have a valid SQLite header.", {
      pluginId: PLUGIN_ID,
    });
  }
  return bytes;
}

async function loadPxd(context: ExtractContext): Promise<LoadedPxd> {
  return openPxdArchive(context, async (metadataEntry, previewEntry) => {
    const metadataBytes = await readMetadataBytes(metadataEntry, context.signal);
    const metadata = parsePxdMetadata(metadataBytes);
    return {
      metadata,
      counts: countPxdLayers(metadata.layers),
      previewEntry: previewEntry.filename,
      previewFormat: previewFormatOf(previewEntry.filename),
      previewBytes: previewEntry.uncompressedSize,
    };
  });
}

function appendLayerLines(nodes: readonly PxdLayerNode[], depth: number, out: string[]): void {
  const indent = "  ".repeat(depth);
  for (const node of nodes) {
    const vis = node.visible ? "visible" : "hidden";
    const parts = [node.kind, vis, `opacity=${Math.round(node.opacity * 100)}%`];
    if (node.blendMode) parts.push(`blend=${node.blendMode}`);
    if (node.width !== undefined && node.height !== undefined) parts.push(`size=${node.width}x${node.height}`);
    out.push(`${indent}- ${node.name} (${parts.join(", ")})`);
    if (node.children?.length) appendLayerLines(node.children, depth + 1, out);
  }
}

function formatSummaryLines(loaded: LoadedPxd, sizeBytes: number): string[] {
  const { metadata, counts } = loaded;
  const lines = [
    "# Pixelmator Pro Document (PXD)",
    "",
    "- **Format**: pxd",
    ...(metadata.width !== undefined && metadata.height !== undefined
      ? [`- **Dimensions**: ${metadata.width} x ${metadata.height}`]
      : []),
    ...(metadata.resolutionDpi !== undefined ? [`- **Resolution**: ${metadata.resolutionDpi} DPI`] : []),
    ...(metadata.appVersion ? [`- **Created With**: ${metadata.appVersion}`] : []),
    `- **Embedded Preview**: ${loaded.previewEntry} (${loaded.previewFormat}, ${loaded.previewBytes} bytes)`,
    `- **File Size**: ${sizeBytes} bytes`,
    `- **Layers**: ${counts.total} total (${counts.visible} visible)`,
  ];
  if (metadata.layers.length > 0) {
    lines.push("", "## Layers");
    appendLayerLines(metadata.layers, 0, lines);
  }
  return lines;
}

function formatLayersLines(layers: readonly PxdLayerNode[]): string[] {
  if (layers.length === 0) {
    return ["# Layers", "", "_No individual layers found in metadata.info._"];
  }
  const lines = ["# Layers", ""];
  appendLayerLines(layers, 0, lines);
  return lines;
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

async function decodePreviewBytes(bytes: Uint8Array, previewName: string, signal: AbortSignal): Promise<RgbaImage> {
  const format = previewFormatOf(previewName);
  let width: number;
  let height: number;
  let data: Uint8ClampedArray;

  if (format === "WEBP") {
    const tightBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const decoded = await webp.decode(tightBuffer);
    if (!decoded || decoded.width < 1 || decoded.height < 1) {
      throw new AgentError("invalid-file", "Embedded WebP preview could not be decoded.", { pluginId: PLUGIN_ID });
    }
    width = decoded.width;
    height = decoded.height;
    data = decoded.data instanceof Uint8ClampedArray ? decoded.data : new Uint8ClampedArray(decoded.data);
  } else if (format === "PNG") {
    const size = pngDimensions(bytes);
    if (!size || size.width < 1 || size.height < 1) {
      throw new AgentError("invalid-file", "Embedded PNG preview is invalid.", { pluginId: PLUGIN_ID });
    }
    if (size.width * size.height > MAX_RENDER_PIXELS) {
      throw new AgentError("resource-limit", "Embedded PNG preview exceeds the image pixel limit.", {
        pluginId: PLUGIN_ID,
      });
    }
    const decoded = decodePng(bytes);
    width = decoded.width;
    height = decoded.height;
    data = decoded.rgba;
  } else if (format === "JPEG") {
    const decoded = jpeg.decode(bytes, {
      useTArray: true,
      formatAsRGBA: true,
      maxResolutionInMP: MAX_RENDER_PIXELS / 1_000_000,
      maxMemoryUsageInMB: 256,
    });
    width = decoded.width;
    height = decoded.height;
    data = new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength);
  } else if (format === "TIFF" || format === "TIF") {
    const { decodeTiffBytes } = await import("@anyfile/general-raster-viewer/tiff");
    const decoded = await decodeTiffBytes(bytes, 0, signal);
    width = decoded.width;
    height = decoded.height;
    data = decoded.rgba;
  } else {
    throw new AgentError("unsupported-capability", `Unsupported Pixelmator preview format: ${format}.`, {
      pluginId: PLUGIN_ID,
    });
  }

  if (width < 1 || height < 1 || width * height > MAX_RENDER_PIXELS) {
    throw new AgentError("resource-limit", "Embedded Pixelmator preview exceeds the image pixel limit.", {
      pluginId: PLUGIN_ID,
    });
  }
  return { width, height, data };
}

const pixelmatorPxdExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const loaded = await loadPxd(context);
    const { metadata, counts } = loaded;
    const payloadMetadata: Record<string, JsonValue> = {
      format: "pxd",
      ...(metadata.width !== undefined ? { width: metadata.width } : {}),
      ...(metadata.height !== undefined ? { height: metadata.height } : {}),
      ...(metadata.resolutionDpi !== undefined ? { resolutionDpi: metadata.resolutionDpi } : {}),
      ...(metadata.appVersion ? { appVersion: metadata.appVersion } : {}),
      previewFormat: loaded.previewFormat,
      previewEntry: loaded.previewEntry,
      previewBytes: loaded.previewBytes,
      sizeBytes: context.source.size,
      layerCount: counts.total,
      visibleLayerCount: counts.visible,
    };
    const targets: TargetEntry[] = [
      { id: "summary", title: "Document summary", kind: "summary" },
      { id: "layers", title: "Layer tree", kind: "layers", size: counts.total },
      { id: "composite", title: "Embedded preview", kind: "image", size: loaded.previewBytes },
    ];
    return { metadata: payloadMetadata, targets };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const target = params.target ?? "summary";
    if (target !== "summary" && target !== "layers" && target !== "composite") {
      throw new AgentError("target-not-found", `Pixelmator target not found: "${target}".`, { pluginId: PLUGIN_ID });
    }
    const loaded = await loadPxd(context);
    let lines = target === "layers"
      ? formatLayersLines(loaded.metadata.layers)
      : formatSummaryLines(loaded, context.source.size);

    let filterApplied: boolean | undefined;
    if (params.filter && params.filter.trim().length > 0) {
      const needle = params.filter.toLowerCase();
      lines = lines.filter((line) => line.toLowerCase().includes(needle));
      filterApplied = true;
    }

    const budget = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
    const page = paginateLines(lines, params.cursor, budget, PLUGIN_ID);
    return {
      content: page.content,
      contentType: "markdown",
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      truncated: page.truncated,
      ...(filterApplied !== undefined ? { filterApplied } : {}),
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
    const target = params.target ?? "composite";
    if (target !== "composite" && target !== "summary") {
      throw new AgentError("target-not-found", `Pixelmator render target not found: "${target}".`, {
        pluginId: PLUGIN_ID,
      });
    }

    const { previewBytes, previewName } = await openPxdArchive(context, async (metadataEntry, previewEntry) => {
      await readMetadataBytes(metadataEntry, context.signal);
      const bytes = await previewEntry.getData(new Uint8ArrayWriter(), { signal: context.signal });
      return { previewBytes: bytes, previewName: previewEntry.filename };
    });

    try {
      const decoded = await decodePreviewBytes(previewBytes, previewName, context.signal);
      return downscaleRgba(decoded, params.maxDimension, PLUGIN_ID);
    } catch (error) {
      mapError(error);
    }
  },
};

export default pixelmatorPxdExtractor;

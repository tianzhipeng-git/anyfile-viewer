import {
  isZipFileEntry,
  openZipReader,
  readZipEntryBytes,
  type ZipEntry,
  type ZipFileEntry,
} from "@anyfile/viewer-zip/bounded";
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
import { assertWithinPixelBudget, decodeJpegImage, decodePngImage } from "@anyfile/viewer-rendering/node-image";

import { inspectPxd, isPxdPreviewName } from "./inspect";
import { countPxdLayers, parsePxdMetadata, type PxdDocumentMetadata, type PxdLayerNode } from "./metadata";

const PLUGIN_ID = "pixelmator-pxd";
const MAX_ENTRIES = 10_000;
const MAX_DIRECTORY_BYTES = 2 * 1024 * 1024;
const MAX_METADATA_BYTES = 16 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 64 * 1024 * 1024;
const MAX_RENDER_PIXELS = 64_000_000;
const PREVIEW_BUDGET = { maxPixels: MAX_RENDER_PIXELS, pluginId: PLUGIN_ID } as const;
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

function fileEntry(entries: readonly ZipEntry[], name: string): ZipFileEntry | undefined {
  const entry = entries.find((candidate) => candidate.filename === name);
  return entry && isZipFileEntry(entry) ? entry : undefined;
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
  run: (metadata: ZipFileEntry, preview: ZipFileEntry) => Promise<T>,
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

  const zipReader = await openZipReader(context.file, context.signal, {
    useCompressionStream: false,
    checkEocd: false,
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
    const preview = previewCandidate && isZipFileEntry(previewCandidate) ? previewCandidate : undefined;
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

async function readMetadataBytes(metadata: ZipFileEntry, signal: AbortSignal): Promise<Uint8Array> {
  const bytes = await readZipEntryBytes(metadata, MAX_METADATA_BYTES, signal, {
    useCompressionStream: false,
    onLimitExceeded: () =>
      new AgentError("resource-limit", "The Pixelmator document exceeds safety size limits.", { pluginId: PLUGIN_ID }),
  });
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

async function decodePreviewBytes(bytes: Uint8Array, previewName: string, signal: AbortSignal): Promise<RgbaImage> {
  const format = previewFormatOf(previewName);
  let decoded: RgbaImage;

  if (format === "PNG") {
    decoded = decodePngImage(bytes, PREVIEW_BUDGET);
  } else if (format === "JPEG") {
    decoded = decodeJpegImage(bytes, PREVIEW_BUDGET);
  } else if (format === "WEBP") {
    const tightBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const result = await webp.decode(tightBuffer);
    if (!result || result.width < 1 || result.height < 1) {
      throw new AgentError("invalid-file", "Embedded WebP preview could not be decoded.", { pluginId: PLUGIN_ID });
    }
    decoded = {
      width: result.width,
      height: result.height,
      data: result.data instanceof Uint8ClampedArray ? result.data : new Uint8ClampedArray(result.data),
    };
  } else if (format === "TIFF" || format === "TIF") {
    const { decodeTiffBytes } = await import("@anyfile/general-raster-viewer/tiff");
    const result = await decodeTiffBytes(bytes, 0, signal);
    decoded = { width: result.width, height: result.height, data: result.rgba };
  } else {
    throw new AgentError("unsupported-capability", `Unsupported Pixelmator preview format: ${format}.`, {
      pluginId: PLUGIN_ID,
    });
  }

  assertWithinPixelBudget(decoded, PREVIEW_BUDGET);
  return decoded;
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
      const bytes = await readZipEntryBytes(previewEntry, MAX_PREVIEW_BYTES, context.signal, {
        useCompressionStream: false,
        onLimitExceeded: () =>
          new AgentError("resource-limit", "The Pixelmator document exceeds safety size limits.", { pluginId: PLUGIN_ID }),
      });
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

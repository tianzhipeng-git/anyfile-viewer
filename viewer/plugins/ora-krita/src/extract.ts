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

import { parseKritaMaindoc, parseOraStackXml } from "./model";
import { OraKritaPackage, PackageEncryptedError, PackageLimitError } from "./package";
import { detectLayeredLayout } from "./probe";
import { countLayers, type LayerNode, type LayerTree } from "./types";

const PLUGIN_ID = "ora-krita";
const COMPOSITE_CANDIDATES = ["mergedimage.png", "Thumbnails/thumbnail.png", "preview.png"] as const;
const MAX_RENDER_PIXELS = 64_000_000;

interface LoadedOraKrita {
  readonly tree: LayerTree;
  readonly counts: { readonly total: number; readonly visible: number };
  readonly compositeEntry?: string;
}

function mapError(error: unknown): never {
  if (error instanceof AgentError || isViewerAbortError(error)) throw error;
  if (error instanceof PackageEncryptedError) {
    throw new AgentError("encrypted-file", "Password-protected layered files are not supported.", {
      pluginId: PLUGIN_ID,
      cause: error,
    });
  }
  if (error instanceof PackageLimitError) {
    throw new AgentError("resource-limit", "The layered image exceeds safety limits.", {
      pluginId: PLUGIN_ID,
      cause: error,
    });
  }
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "The file is not a readable OpenRaster or Krita document.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

function findCompositeEntry(pkg: OraKritaPackage): string | undefined {
  return COMPOSITE_CANDIDATES.find((candidate) => pkg.has(candidate));
}

async function withPackage<T>(
  context: ExtractContext,
  run: (pkg: OraKritaPackage, layout: "ora" | "kra") => Promise<T>,
): Promise<T> {
  if (context.signal.aborted) throw abortError();
  let pkg: OraKritaPackage | undefined;
  try {
    pkg = await OraKritaPackage.open(context.file, context.signal);
    const layout = detectLayeredLayout(pkg.names);
    if (!layout) {
      throw new AgentError("invalid-file", "The file is not a readable OpenRaster or Krita document.", {
        pluginId: PLUGIN_ID,
      });
    }
    const result = await run(pkg, layout);
    if (context.signal.aborted) throw abortError();
    return result;
  } catch (error) {
    if (context.signal.aborted) throw abortError();
    return mapError(error);
  } finally {
    await pkg?.close();
  }
}

async function loadDocument(context: ExtractContext): Promise<LoadedOraKrita> {
  return withPackage(context, async (pkg, layout) => {
    const xml = await pkg.text(layout === "ora" ? "stack.xml" : "maindoc.xml");
    const tree = layout === "ora" ? parseOraStackXml(xml) : parseKritaMaindoc(xml);
    return {
      tree,
      counts: countLayers(tree.layers),
      compositeEntry: findCompositeEntry(pkg),
    };
  });
}

function appendLayerLines(nodes: readonly LayerNode[], depth: number, out: string[]): void {
  const indent = "  ".repeat(depth);
  for (const node of nodes) {
    const vis = node.visible ? "visible" : "hidden";
    const parts = [node.kind, vis, `opacity=${Math.round(node.opacity * 100)}%`];
    if (node.blendMode) parts.push(`blend=${node.blendMode}`);
    out.push(`${indent}- ${node.name} (${parts.join(", ")})`);
    if (node.children?.length) appendLayerLines(node.children, depth + 1, out);
  }
}

function formatSummaryLines(loaded: LoadedOraKrita, sizeBytes: number): string[] {
  const { tree, counts, compositeEntry } = loaded;
  const label = tree.format === "ora" ? "OpenRaster (ORA)" : "Krita (KRA)";
  const lines = [
    `# ${label} Document`,
    "",
    `- **Format**: ${tree.format}`,
    `- **Dimensions**: ${tree.width} x ${tree.height}`,
    `- **File Size**: ${sizeBytes} bytes`,
    `- **Composite Preview**: ${compositeEntry ?? "none"}`,
    `- **Layers**: ${counts.total} total (${counts.visible} visible)`,
  ];
  if (tree.layers.length > 0) {
    lines.push("", "## Layers");
    appendLayerLines(tree.layers, 0, lines);
  }
  return lines;
}

function formatLayersLines(layers: readonly LayerNode[]): string[] {
  if (layers.length === 0) {
    return ["# Layers", "", "_No layers declared in this document._"];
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

const oraKritaExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const { tree, counts, compositeEntry } = await loadDocument(context);
    const metadata: Record<string, JsonValue> = {
      format: tree.format,
      width: tree.width,
      height: tree.height,
      sizeBytes: context.source.size,
      layerCount: counts.total,
      visibleLayerCount: counts.visible,
      hasComposite: compositeEntry !== undefined,
      ...(compositeEntry ? { compositeEntry } : {}),
    };
    const targets: TargetEntry[] = [
      { id: "summary", title: "Document summary", kind: "summary" },
      { id: "layers", title: "Layer tree", kind: "layers", size: counts.total },
      ...(compositeEntry
        ? [
            {
              id: "composite",
              title: "Composite preview",
              kind: "image",
              ...(tree.width > 0 && tree.height > 0 ? { size: tree.width * tree.height } : {}),
            },
          ]
        : []),
    ];
    return { metadata, targets };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const target = params.target ?? "summary";
    if (target !== "summary" && target !== "layers" && target !== "composite") {
      throw new AgentError("target-not-found", `ORA/KRA target not found: "${target}".`, { pluginId: PLUGIN_ID });
    }
    const loaded = await loadDocument(context);
    if (target === "composite" && !loaded.compositeEntry) {
      throw new AgentError("target-not-found", `ORA/KRA target not found: "${target}".`, { pluginId: PLUGIN_ID });
    }
    let lines = target === "layers"
      ? formatLayersLines(loaded.tree.layers)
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
      throw new AgentError("target-not-found", `ORA/KRA render target not found: "${target}".`, {
        pluginId: PLUGIN_ID,
      });
    }

    const pngBytes = await withPackage(context, async (pkg) => {
      for (const path of COMPOSITE_CANDIDATES) {
        if (!pkg.has(path)) continue;
        const bytes = await pkg.bytes(path);
        if (bytes.byteLength > 0) return bytes;
      }
      throw new AgentError(
        "unsupported-capability",
        "No embedded composite preview image is present in this layered document.",
        { pluginId: PLUGIN_ID },
      );
    });

    const size = pngDimensions(pngBytes);
    if (!size || size.width < 1 || size.height < 1) {
      throw new AgentError("invalid-file", "Embedded composite preview is not a valid PNG image.", {
        pluginId: PLUGIN_ID,
      });
    }
    if (size.width * size.height > MAX_RENDER_PIXELS) {
      throw new AgentError("resource-limit", "Embedded composite preview exceeds the image pixel limit.", {
        pluginId: PLUGIN_ID,
      });
    }

    let decoded: ReturnType<typeof decodePng>;
    try {
      decoded = decodePng(pngBytes);
    } catch (error) {
      mapError(error);
    }
    return downscaleRgba({ width: decoded.width, height: decoded.height, data: decoded.rgba }, params.maxDimension, PLUGIN_ID);
  },
};

export default oraKritaExtractor;

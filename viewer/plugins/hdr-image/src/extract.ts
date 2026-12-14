import {
  downscaleRgba,
  AgentError,
  HARD_READ_MAX_BYTES,
  ViewerError,
  abortError,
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
import {
  buildExrPartMetadata,
  buildExrPartSummaries,
  ExrDocument,
  readExrHeadersFromSource,
  type ParsedExrHeaders,
} from "./exr-decoder";
import { isOpenExrHeader, isRadianceHdrHeader } from "./probe";
import {
  decodeRadianceHdr,
  inspectRadianceHdrHeader,
  RADIANCE_HDR_MAX_HEADER_BYTES,
  type RadianceHdrHeader,
} from "./radiance-hdr";
import { DEFAULT_TONE_MAP, isLikelyEquirectangular, toneMapToRgba8 } from "./tone-map";
import {
  MAX_HDR_INPUT_BYTES,
  type HdrDecodedFrame,
  type HdrMetadataEntry,
  type HdrPartSummary,
} from "./types";

const PLUGIN_ID = "hdr-image";
const MAGIC_PROBE_BYTES = 16;

type InspectedHdr =
  | { readonly kind: "openexr"; readonly headers: ParsedExrHeaders; readonly parts: readonly HdrPartSummary[] }
  | { readonly kind: "radiance-hdr"; readonly header: RadianceHdrHeader; readonly parts: readonly HdrPartSummary[] };

function mapError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  if (error instanceof ViewerError) {
    const code = error.code === "resource-limit" ? "resource-limit" : "invalid-file";
    throw new AgentError(code, error.message, { pluginId: PLUGIN_ID, cause: error });
  }
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "Failed to decode HDR / OpenEXR image.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

async function inspectHdrSource(context: ExtractContext): Promise<InspectedHdr> {
  if (context.signal.aborted) throw abortError();
  const magic = await context.source.read(0, Math.min(MAGIC_PROBE_BYTES, context.source.size), context.signal);
  if (context.signal.aborted) throw abortError();
  try {
    if (isOpenExrHeader(magic)) {
      const headers = await readExrHeadersFromSource(context.source, context.signal);
      return { kind: "openexr", headers, parts: buildExrPartSummaries(headers.parts) };
    }
    const prefix = await context.source.read(
      0,
      Math.min(RADIANCE_HDR_MAX_HEADER_BYTES, context.source.size),
      context.signal,
    );
    if (context.signal.aborted) throw abortError();
    if (isRadianceHdrHeader(prefix)) {
      const header = inspectRadianceHdrHeader(prefix);
      return { kind: "radiance-hdr", header, parts: [header.part] };
    }
    throw new AgentError("invalid-file", "Unrecognized OpenEXR or Radiance HDR file.", { pluginId: PLUGIN_ID });
  } catch (error) {
    mapError(error);
  }
}

async function readHdrBytesForRender(context: ExtractContext): Promise<Uint8Array> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > MAX_HDR_INPUT_BYTES) {
    throw new AgentError(
      "resource-limit",
      `HDR file size (${(context.source.size / (1024 * 1024)).toFixed(1)} MiB) exceeds the 256 MiB limit.`,
      { pluginId: PLUGIN_ID },
    );
  }
  const bytes = await context.source.read(0, context.source.size, context.signal);
  if (context.signal.aborted) throw abortError();
  return bytes;
}

function parsePartTarget(
  target: string,
  parts: readonly HdrPartSummary[],
): { readonly partIndex: number; readonly layerId: string } {
  const match = /^part:(\d+):(.+)$/.exec(target);
  if (!match) {
    throw new AgentError("target-not-found", `HDR target not found: "${target}".`, { pluginId: PLUGIN_ID });
  }
  const partIndex = Number.parseInt(match[1], 10);
  const layerId = match[2];
  const part = parts[partIndex];
  if (!part || !part.layers.some((layer) => layer.id === layerId)) {
    throw new AgentError("target-not-found", `HDR target not found: "${target}".`, { pluginId: PLUGIN_ID });
  }
  return { partIndex, layerId };
}

function resolveTargetSelection(
  inspected: InspectedHdr,
  target?: string,
): { readonly partIndex: number; readonly layerId: string; readonly hasAlpha: boolean; readonly metadata: readonly HdrMetadataEntry[] } {
  let partIndex = 0;
  let layerId: string;
  if (!target || target === "summary") {
    const first = inspected.parts[0];
    if (!first || !first.layers[0]) {
      throw new AgentError("invalid-file", "HDR image contains no readable parts.", { pluginId: PLUGIN_ID });
    }
    layerId = first.layers[0].id;
  } else {
    const parsed = parsePartTarget(target, inspected.parts);
    partIndex = parsed.partIndex;
    layerId = parsed.layerId;
  }
  const partSummary = inspected.parts[partIndex]!;
  const layer = partSummary.layers.find((entry) => entry.id === layerId) ?? partSummary.layers[0]!;
  const metadata = inspected.kind === "openexr"
    ? buildExrPartMetadata(inspected.headers.parts[partIndex]!)
    : inspected.header.metadata;
  return { partIndex, layerId: layer.id, hasAlpha: layer.hasAlpha, metadata };
}

function formatHeaderSummaryMarkdown(
  inspected: InspectedHdr,
  selection: ReturnType<typeof resolveTargetSelection>,
  sizeBytes: number,
): string[] {
  const activePart = inspected.parts[selection.partIndex]!;
  const lines: string[] = [
    `# ${inspected.kind === "openexr" ? "OpenEXR" : "Radiance HDR"} Image`,
    "",
    `- **Format**: ${inspected.kind}`,
    `- **Dimensions**: ${activePart.width} x ${activePart.height}`,
    `- **File Size**: ${sizeBytes} bytes`,
    `- **Active Part / Layer**: part ${selection.partIndex} / ${selection.layerId}`,
    `- **Alpha Channel**: ${selection.hasAlpha ? "yes" : "no"}`,
    `- **Equirectangular**: ${isLikelyEquirectangular(activePart.width, activePart.height, activePart.envmap) ? "yes" : "no"}`,
    "",
    "## Parts & Layers",
  ];

  for (const part of inspected.parts) {
    lines.push(
      `- Part ${part.index} (${part.name}): ${part.width}x${part.height}, compression=${part.compression}, tiled=${part.tiled}, channels=${part.channelCount}`,
    );
    for (const layer of part.layers) {
      lines.push(
        `  - \`part:${part.index}:${layer.id}\` — ${layer.label} (${layer.kind}, channels: ${layer.channels.join(", ")})`,
      );
    }
  }

  if (selection.metadata.length > 0) {
    lines.push("", "## Header Metadata");
    for (const entry of selection.metadata) {
      lines.push(`- **${entry.key}**: ${entry.value}`);
    }
  }

  return lines;
}

const hdrImageExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const parsed = await inspectHdrSource(context);
    const primary = parsed.parts[0];
    if (!primary) {
      throw new AgentError("invalid-file", "HDR image contains no readable parts.", { pluginId: PLUGIN_ID });
    }

    const targets: TargetEntry[] = [
      { id: "summary", title: "Image summary & metadata", kind: "summary" },
    ];
    for (const part of parsed.parts) {
      for (const layer of part.layers) {
        targets.push({
          id: `part:${part.index}:${layer.id}`,
          title: parsed.parts.length > 1 ? `${part.name} / ${layer.label}` : layer.label,
          kind: "layer",
          size: part.width * part.height,
        });
      }
    }

    const metadata: Record<string, JsonValue> = {
      format: parsed.kind,
      width: primary.width,
      height: primary.height,
      sizeBytes: context.source.size,
      compression: primary.compression,
      tiled: primary.tiled,
      partCount: parsed.parts.length,
      channelCount: primary.channelCount,
      layers: primary.layers.map((layer) => layer.id),
      isEquirectangular: isLikelyEquirectangular(primary.width, primary.height, primary.envmap),
      ...(primary.envmap ? { envmap: primary.envmap } : {}),
    };

    return { metadata, targets };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const inspected = await inspectHdrSource(context);
    const selection = resolveTargetSelection(inspected, params.target);

    let lines = formatHeaderSummaryMarkdown(inspected, selection, context.source.size);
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
    const inspected = await inspectHdrSource(context);
    const selection = resolveTargetSelection(inspected, params.target);
    const bytes = await readHdrBytesForRender(context);
    let frame: HdrDecodedFrame;
    try {
      frame = inspected.kind === "openexr"
        ? ExrDocument.parse(bytes).decodeLayer(selection.partIndex, selection.layerId)
        : decodeRadianceHdr(bytes);
    } catch (error) {
      mapError(error);
    }

    const rgba8 = new Uint8ClampedArray(frame.width * frame.height * 4);
    toneMapToRgba8(frame.rgba, rgba8, {
      ...DEFAULT_TONE_MAP,
      exposure: frame.dynamicRange.suggestedExposure,
    });

    return downscaleRgba({ width: frame.width, height: frame.height, data: rgba8 }, params.maxDimension, PLUGIN_ID);
  },
};

export default hdrImageExtractor;

import {
  abortError,
  AgentError,
  downscaleRgba,
  HARD_READ_MAX_BYTES,
  isViewerAbortError,
  paginateLines,
  ViewerError,
  type ExtractContext,
  type InspectPayload,
  type JsonValue,
  type ReadParams,
  type ReadResult,
  type RgbaImage,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import { decodeTextureSurface, renderSurfaceToRgba8 } from "./decode-surface";
import { parseGpuTextureHeaderBytes } from "./probe";
import {
  CUBEMAP_FACE_LABELS,
  MAX_GPU_TEXTURE_INPUT_BYTES,
  PROBE_HEADER_BYTES,
  type GpuChannelMode,
  type GpuTextureInfo,
  type SurfaceSelection,
} from "./types";

const PLUGIN_ID = "gpu-texture";

function mapError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  if (error instanceof ViewerError) {
    const code =
      error.code === "resource-limit"
        ? "resource-limit"
        : error.code === "unsupported-environment"
          ? "runtime-unavailable"
          : "invalid-file";
    throw new AgentError(code, error.message, { pluginId: PLUGIN_ID, cause: error });
  }
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "Failed to parse GPU texture.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

async function loadTextureHeader(context: ExtractContext): Promise<GpuTextureInfo> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > MAX_GPU_TEXTURE_INPUT_BYTES) {
    throw new AgentError(
      "resource-limit",
      `GPU texture size (${(context.source.size / (1024 * 1024)).toFixed(1)} MiB) exceeds the 256 MiB limit.`,
      { pluginId: PLUGIN_ID },
    );
  }
  if (context.source.size < 64) {
    throw new AgentError("invalid-file", "File is too small to be a valid GPU texture.", {
      pluginId: PLUGIN_ID,
    });
  }
  const headLen = Math.min(context.source.size, PROBE_HEADER_BYTES);
  const head = await context.source.read(0, headLen, context.signal);
  if (context.signal.aborted) throw abortError();
  try {
    const info = parseGpuTextureHeaderBytes(head, context.source.size);
    if (!info) {
      throw new AgentError("invalid-file", "Unrecognized DDS, KTX, or KTX2 signature.", {
        pluginId: PLUGIN_ID,
      });
    }
    return info;
  } catch (error) {
    mapError(error);
  }
}

interface ParsedRenderTarget {
  readonly selection: SurfaceSelection;
  readonly channel: GpuChannelMode;
}

const VALID_CHANNELS = new Set<GpuChannelMode>(["rgba", "rgb", "r", "g", "b", "a", "normal"]);

function parseTextureTarget(target: string, info: GpuTextureInfo): ParsedRenderTarget {
  if (target === "summary") {
    return {
      selection: {
        mipLevel: 0,
        faceIndex: 0,
        layerIndex: 0,
        depthIndex: 0,
        cubemapCross: info.isCubemap && info.faceCount === 6,
      },
      channel: "rgba",
    };
  }
  if (target === "cubemap-cross") {
    if (!info.isCubemap || info.faceCount !== 6) {
      throw new AgentError("target-not-found", "Texture is not a 6-face cubemap.", {
        pluginId: PLUGIN_ID,
      });
    }
    return {
      selection: { mipLevel: 0, faceIndex: 0, layerIndex: 0, depthIndex: 0, cubemapCross: true },
      channel: "rgba",
    };
  }

  let mipLevel = 0;
  let faceIndex = 0;
  let layerIndex = 0;
  let depthIndex = 0;
  let cubemapCross = false;
  let channel: GpuChannelMode = "rgba";

  const parts = target.split(":");
  if (parts.length % 2 !== 0) {
    throw new AgentError("target-not-found", `Invalid GPU texture target: "${target}".`, {
      pluginId: PLUGIN_ID,
    });
  }
  for (let i = 0; i < parts.length; i += 2) {
    const key = parts[i]!;
    const val = parts[i + 1]!;
    if (key === "mip") {
      mipLevel = Number.parseInt(val, 10);
      if (!Number.isInteger(mipLevel) || mipLevel < 0 || mipLevel >= info.mipCount) {
        throw new AgentError(
          "target-not-found",
          `Mip level ${val} out of range (0..${info.mipCount - 1}).`,
          { pluginId: PLUGIN_ID },
        );
      }
    } else if (key === "face") {
      if (val === "cross") {
        if (!info.isCubemap || info.faceCount !== 6) {
          throw new AgentError("target-not-found", "Texture is not a 6-face cubemap.", {
            pluginId: PLUGIN_ID,
          });
        }
        cubemapCross = true;
      } else {
        faceIndex = Number.parseInt(val, 10);
        if (!Number.isInteger(faceIndex) || faceIndex < 0 || faceIndex >= info.faceCount) {
          throw new AgentError(
            "target-not-found",
            `Face index ${val} out of range (0..${info.faceCount - 1}).`,
            { pluginId: PLUGIN_ID },
          );
        }
      }
    } else if (key === "layer") {
      layerIndex = Number.parseInt(val, 10);
      if (!Number.isInteger(layerIndex) || layerIndex < 0 || layerIndex >= info.layerCount) {
        throw new AgentError(
          "target-not-found",
          `Layer index ${val} out of range (0..${info.layerCount - 1}).`,
          { pluginId: PLUGIN_ID },
        );
      }
    } else if (key === "depth") {
      const maxDepth = info.mipLevels[mipLevel]?.depth ?? 1;
      depthIndex = Number.parseInt(val, 10);
      if (!Number.isInteger(depthIndex) || depthIndex < 0 || depthIndex >= maxDepth) {
        throw new AgentError(
          "target-not-found",
          `Depth slice ${val} out of range (0..${maxDepth - 1}).`,
          { pluginId: PLUGIN_ID },
        );
      }
    } else if (key === "channel") {
      if (!VALID_CHANNELS.has(val as GpuChannelMode)) {
        throw new AgentError("target-not-found", `Unknown channel mode: "${val}".`, {
          pluginId: PLUGIN_ID,
        });
      }
      channel = val as GpuChannelMode;
    } else {
      throw new AgentError("target-not-found", `Unknown GPU texture target key: "${key}".`, {
        pluginId: PLUGIN_ID,
      });
    }
  }

  return {
    selection: { mipLevel, faceIndex, layerIndex, depthIndex, cubemapCross },
    channel,
  };
}

function formatTextureMarkdown(info: GpuTextureInfo): string[] {
  const lines: string[] = [
    `# ${info.containerLabel} GPU Texture`,
    "",
    `- **Container**: ${info.containerLabel}`,
    `- **Pixel Format**: ${info.format.label} (\`${info.rawFormatCode}\`)`,
    `- **Dimensions**: ${info.isVolume ? `${info.width} × ${info.height} × ${info.depth}` : `${info.width} × ${info.height}`}`,
    `- **Mipmap Levels**: ${info.mipCount}`,
    `- **Cubemap**: ${info.isCubemap ? `Yes (${info.faceCount} faces)` : "No"}`,
    `- **Array Layers**: ${info.layerCount}`,
    `- **Color Space**: ${info.format.isHdr ? "Linear HDR" : info.format.isSrgb ? "sRGB" : "Linear"}`,
    `- **Supercompression**: ${info.supercompression}`,
    `- **Decodable**: ${info.decodable ? "Yes" : `No (${info.unsupportedReason ?? "metadata-only"})`}`,
    `- **File Size**: ${info.fileSize} bytes`,
    "",
    "## Mipmap Chain",
    "| Level | Dimensions | Byte Offset | Encoded Bytes | Slice Bytes |",
    "|---:|---|---:|---:|---:|",
  ];

  for (const mip of info.mipLevels) {
    const dim = mip.depth > 1 ? `${mip.width}×${mip.height}×${mip.depth}` : `${mip.width}×${mip.height}`;
    lines.push(
      `| ${mip.level} | ${dim} | ${mip.byteOffset} | ${mip.byteLength} | ${mip.sliceByteLength} |`,
    );
  }

  if (info.metadata.length > 0) {
    lines.push("", "## Key-Value Metadata");
    for (const entry of info.metadata) {
      lines.push(`- **${entry.key}**: ${entry.value}`);
    }
  }

  return lines;
}

const gpuTextureExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const info = await loadTextureHeader(context);
    const targets: TargetEntry[] = [
      { id: "summary", title: "Texture header, mipmap table & metadata", kind: "summary" },
    ];

    if (info.decodable) {
      if (info.isCubemap && info.faceCount === 6) {
        targets.push({
          id: "cubemap-cross",
          title: `Cubemap 4×3 cross (${info.width * 4}×${info.height * 3})`,
          kind: "view",
        });
        for (let f = 0; f < info.faceCount; f += 1) {
          targets.push({
            id: `face:${f}`,
            title: `Cubemap face ${CUBEMAP_FACE_LABELS[f] ?? f} (${info.width}×${info.height})`,
            kind: "face",
            size: info.mipLevels[0]?.sliceByteLength,
          });
        }
      }
      for (const mip of info.mipLevels) {
        targets.push({
          id: `mip:${mip.level}`,
          title: `Mip ${mip.level} (${mip.width}×${mip.height})`,
          kind: "mip",
          size: mip.sliceByteLength,
        });
      }
    }

    const metadata: Record<string, JsonValue> = {
      container: info.container,
      containerLabel: info.containerLabel,
      format: info.format.id,
      formatLabel: info.format.label,
      rawFormatCode: info.rawFormatCode,
      width: info.width,
      height: info.height,
      depth: info.depth,
      mipCount: info.mipCount,
      faceCount: info.faceCount,
      layerCount: info.layerCount,
      isCubemap: info.isCubemap,
      isVolume: info.isVolume,
      isSrgb: info.format.isSrgb,
      isHdr: info.format.isHdr,
      compressed: info.format.compressed,
      supercompression: info.supercompression,
      decodable: info.decodable,
      sizeBytes: info.fileSize,
    };

    return { metadata, targets };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const info = await loadTextureHeader(context);
    if (params.target && params.target !== "summary") {
      parseTextureTarget(params.target, info);
    }

    let lines = formatTextureMarkdown(info);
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
    const info = await loadTextureHeader(context);
    if (!info.decodable) {
      throw new AgentError(
        "unsupported-capability",
        info.unsupportedReason ?? `Format ${info.format.label} cannot be decoded to pixels.`,
        { pluginId: PLUGIN_ID },
      );
    }

    const defaultTarget = info.isCubemap && info.faceCount === 6 ? "cubemap-cross" : "mip:0";
    const parsed = parseTextureTarget(params.target ?? defaultTarget, info);

    try {
      const surface = await decodeTextureSurface(
        info,
        (offset, length, sig) => context.source.read(offset, length, sig),
        parsed.selection,
        context.signal,
      );
      const rgba = renderSurfaceToRgba8(surface, parsed.channel, 0);
      return downscaleRgba(
        { width: surface.width, height: surface.height, data: rgba },
        params.maxDimension,
        PLUGIN_ID,
      );
    } catch (error) {
      mapError(error);
    }
  },
};

export default gpuTextureExtractor;

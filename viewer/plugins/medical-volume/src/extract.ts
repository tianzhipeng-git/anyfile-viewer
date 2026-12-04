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
import { parseVolumeBytes } from "./parser";
import {
  getPlaneSliceCount,
  renderSliceRgba,
  renderTriPlanarCompositeRgba,
} from "./slice-renderer";
import {
  MAX_VOLUME_INPUT_BYTES,
  type VolumeData,
  type VolumePlane,
} from "./types";

const PLUGIN_ID = "medical-volume";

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
    error instanceof Error ? error.message : "Failed to parse medical/scientific volume.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

async function loadVolume(context: ExtractContext): Promise<VolumeData> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > MAX_VOLUME_INPUT_BYTES) {
    throw new AgentError(
      "resource-limit",
      `Volume file size (${(context.source.size / (1024 * 1024)).toFixed(1)} MiB) exceeds the 256 MiB limit.`,
      { pluginId: PLUGIN_ID },
    );
  }
  const bytes = await context.source.read(0, context.source.size, context.signal);
  if (context.signal.aborted) throw abortError();
  try {
    return await parseVolumeBytes(bytes.slice(), context.signal);
  } catch (error) {
    mapError(error);
  }
}

function parseSliceTarget(
  target: string,
  volume: VolumeData,
): { readonly kind: "mpr" } | { readonly kind: "plane"; readonly plane: VolumePlane; readonly sliceIndex: number } {
  if (target === "mpr" || target === "summary") {
    return { kind: "mpr" };
  }
  const match = /^(axial|coronal|sagittal)(?::(\d+))?$/.exec(target);
  if (!match) {
    throw new AgentError("target-not-found", `Volume target not found: "${target}".`, { pluginId: PLUGIN_ID });
  }
  const plane = match[1] as VolumePlane;
  const count = getPlaneSliceCount(volume, plane);
  const index = match[2] !== undefined ? Number.parseInt(match[2], 10) : Math.floor(count / 2);
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new AgentError(
      "target-not-found",
      `Slice index ${index} out of range for ${plane} plane (0..${count - 1}).`,
      { pluginId: PLUGIN_ID },
    );
  }
  return { kind: "plane", plane, sliceIndex: index };
}

function formatVolumeMarkdown(volume: VolumeData, sizeBytes: number): string[] {
  const [nx, ny, nz] = volume.dims;
  const [sx, sy, sz] = volume.spacing;
  const lines: string[] = [
    `# ${volume.format.toUpperCase()} Volume`,
    "",
    `- **Format**: ${volume.format}${volume.compressed ? " (gzip)" : ""}`,
    `- **Dimensions**: ${volume.dimT > 1 ? `${nx} × ${ny} × ${nz} × ${volume.dimT}` : `${nx} × ${ny} × ${nz}`}`,
    `- **Voxel Spacing**: ${sx.toFixed(3)} × ${sy.toFixed(3)} × ${sz.toFixed(3)} ${volume.spaceUnit}`,
    `- **Data Type**: ${volume.dataType} (${volume.components} component${volume.components > 1 ? "s" : ""})`,
    `- **File Size**: ${sizeBytes} bytes`,
    `- **Intensity Range**: min=${volume.stats.min.toFixed(4)}, max=${volume.stats.max.toFixed(4)}, mean=${volume.stats.mean.toFixed(4)}`,
    `- **Auto Window/Level**: center=${volume.stats.defaultWindow.center.toFixed(2)}, width=${volume.stats.defaultWindow.width.toFixed(2)} (p02=${volume.stats.p02.toFixed(2)}, p98=${volume.stats.p98.toFixed(2)})`,
  ];

  if (volume.coordinateSpace) {
    lines.push(`- **Coordinate Space**: ${volume.coordinateSpace}`);
  }
  if (volume.description) {
    lines.push(`- **Description**: ${volume.description}`);
  }
  if (volume.affine) {
    lines.push("", "## Affine Matrix (Voxel → Physical)");
    for (let row = 0; row < 4; row += 1) {
      const r = volume.affine.slice(row * 4, row * 4 + 4).map((v) => v.toFixed(4));
      lines.push(`- [${r.join(", ")}]`);
    }
  }

  lines.push("", "## Renderable Slice Targets");
  lines.push(`- \`mpr\` — Tri-planar composite (Axial, Coronal, Sagittal)`);
  lines.push(`- \`axial\` / \`axial:0\`..\`axial:${nz - 1}\` — Axial slices (${nx}×${ny})`);
  lines.push(`- \`coronal\` / \`coronal:0\`..\`coronal:${ny - 1}\` — Coronal slices (${nx}×${nz})`);
  lines.push(`- \`sagittal\` / \`sagittal:0\`..\`sagittal:${nx - 1}\` — Sagittal slices (${ny}×${nz})`);

  if (volume.metadata.length > 0) {
    lines.push("", "## Header Metadata");
    for (const entry of volume.metadata) {
      lines.push(`- **${entry.key}**: ${entry.value}`);
    }
  }

  return lines;
}

const medicalVolumeExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const volume = await loadVolume(context);
    const [nx, ny, nz] = volume.dims;
    const [sx, sy, sz] = volume.spacing;

    const targets: TargetEntry[] = [
      { id: "summary", title: "Volume summary & header metadata", kind: "summary" },
      { id: "mpr", title: "Tri-planar MPR composite (Axial / Coronal / Sagittal)", kind: "view" },
      { id: "axial", title: `Axial middle slice (${Math.floor(nz / 2)}/${nz - 1})`, kind: "slice", size: nx * ny },
      { id: "coronal", title: `Coronal middle slice (${Math.floor(ny / 2)}/${ny - 1})`, kind: "slice", size: nx * nz },
      { id: "sagittal", title: `Sagittal middle slice (${Math.floor(nx / 2)}/${nx - 1})`, kind: "slice", size: ny * nz },
    ];

    const metadata: Record<string, JsonValue> = {
      format: volume.format,
      compressed: volume.compressed,
      dataType: volume.dataType,
      components: volume.components,
      dimensions: [nx, ny, nz],
      dimT: volume.dimT,
      spacing: [sx, sy, sz],
      spaceUnit: volume.spaceUnit,
      sizeBytes: context.source.size,
      intensityMin: volume.stats.min,
      intensityMax: volume.stats.max,
      intensityMean: volume.stats.mean,
      defaultWindowCenter: volume.stats.defaultWindow.center,
      defaultWindowWidth: volume.stats.defaultWindow.width,
      ...(volume.coordinateSpace ? { coordinateSpace: volume.coordinateSpace } : {}),
      ...(volume.description ? { description: volume.description } : {}),
    };

    return { metadata, targets };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const volume = await loadVolume(context);
    if (params.target && params.target !== "summary") {
      // Validate target even for read so invalid targets report target-not-found
      parseSliceTarget(params.target, volume);
    }

    let lines = formatVolumeMarkdown(volume, context.source.size);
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
    const volume = await loadVolume(context);
    const [nx, ny, nz] = volume.dims;
    const parsed = parseSliceTarget(params.target ?? "mpr", volume);

    if (parsed.kind === "mpr") {
      const composite = renderTriPlanarCompositeRgba(
        volume,
        {
          axial: Math.floor(nz / 2),
          coronal: Math.floor(ny / 2),
          sagittal: Math.floor(nx / 2),
        },
        volume.stats.defaultWindow,
        "grayscale",
        0,
        params.maxDimension,
      );
      return downscaleRgba(composite, params.maxDimension, PLUGIN_ID);
    }

    const slice = renderSliceRgba(
      volume,
      parsed.plane,
      parsed.sliceIndex,
      volume.stats.defaultWindow,
      "grayscale",
      0,
    );
    return downscaleRgba(
      { width: slice.width, height: slice.height, data: slice.rgba },
      params.maxDimension,
      PLUGIN_ID,
    );
  },
};

export default medicalVolumeExtractor;

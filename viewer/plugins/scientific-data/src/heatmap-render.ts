import { AgentError, abortError, downscaleRgba, type RgbaImage } from "@anyfile/viewer-protocol";
import {
  totalElementsOf,
  type DatasetInfo,
  type HeatmapResult,
  type ScientificDataSource,
  type TreeNode,
} from "./types";

const PLUGIN_ID = "scientific-data";
export const MAX_TREE_NODES = 1_000;
export const MAX_TREE_GROUPS = 200;

export type ColormapName = "viridis" | "grayscale" | "inferno" | "coolwarm";
export type ScaleMode = "full" | "clipped";

type RgbStop = readonly [number, number, number];

export const PALETTES: Record<ColormapName, readonly RgbStop[]> = {
  viridis: [
    [68, 1, 84],
    [59, 82, 139],
    [33, 145, 140],
    [94, 201, 98],
    [253, 231, 37],
  ],
  grayscale: [
    [12, 12, 14],
    [128, 128, 128],
    [248, 248, 248],
  ],
  inferno: [
    [0, 0, 4],
    [87, 16, 110],
    [188, 55, 84],
    [249, 142, 9],
    [252, 255, 164],
  ],
  coolwarm: [
    [59, 76, 192],
    [141, 176, 254],
    [221, 221, 221],
    [244, 154, 123],
    [180, 4, 38],
  ],
};

export function sampleColor(palette: readonly RgbStop[], t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (palette.length - 1);
  const idx = Math.min(palette.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = palette[idx];
  const b = palette[idx + 1];
  return [
    Math.round(a[0] + (b[0] - a[0]) * frac),
    Math.round(a[1] + (b[1] - a[1]) * frac),
    Math.round(a[2] + (b[2] - a[2]) * frac),
  ];
}

export function computeRange(result: HeatmapResult, mode: ScaleMode): { lo: number; hi: number } {
  if (mode === "full" || result.finiteCount < 20) {
    return { lo: result.min, hi: result.max };
  }
  const finite = new Float64Array(result.finiteCount);
  let k = 0;
  for (let i = 0; i < result.data.length; i += 1) {
    const v = result.data[i];
    if (Number.isFinite(v)) finite[k++] = v;
  }
  finite.sort();
  const lo = finite[Math.floor(k * 0.02)] ?? result.min;
  const hi = finite[Math.min(k - 1, Math.floor(k * 0.98))] ?? result.max;
  return hi > lo ? { lo, hi } : { lo: result.min, hi: result.max };
}

/** Rasterizes a 2D heatmap slice into an RGBA8 buffer, optionally downscaled to `maxDimension`. */
export function renderHeatmapRgba(
  result: HeatmapResult,
  options: {
    readonly colormap?: ColormapName;
    readonly scaleMode?: ScaleMode;
    readonly maxDimension?: number;
  } = {},
): RgbaImage {
  if (result.width <= 0 || result.height <= 0) {
    throw new AgentError("target-not-found", "Heatmap slice is empty.", { pluginId: PLUGIN_ID });
  }
  const colormap = options.colormap ?? "viridis";
  const scaleMode = options.scaleMode ?? "full";
  const { lo, hi } = computeRange(result, scaleMode);
  const palette = PALETTES[colormap];
  const span = hi > lo ? hi - lo : 1;
  const data = new Uint8ClampedArray(result.width * result.height * 4);

  for (let i = 0; i < result.data.length; i += 1) {
    const v = result.data[i];
    const off = i * 4;
    if (!Number.isFinite(v)) {
      data[off] = 64;
      data[off + 1] = 64;
      data[off + 2] = 64;
      data[off + 3] = 255;
    } else {
      const t = hi > lo ? (v - lo) / span : 0.5;
      const [r, g, b] = sampleColor(palette, t);
      data[off] = r;
      data[off + 1] = g;
      data[off + 2] = b;
      data[off + 3] = 255;
    }
  }

  const image: RgbaImage = { width: result.width, height: result.height, data };
  return options.maxDimension !== undefined
    ? downscaleRgba(image, options.maxDimension, PLUGIN_ID)
    : image;
}

/** Resolves a node by walking only its ancestors, so reads and renders never list the whole tree. */
export async function findNode(
  source: ScientificDataSource,
  path: string,
  signal?: AbortSignal,
): Promise<TreeNode | undefined> {
  let children = source.summary.rootChildren;
  let current = "";
  const segments = path.split("/").filter(Boolean);
  for (const [index, segment] of segments.entries()) {
    if (signal?.aborted) throw abortError();
    current += `/${segment}`;
    const node = children.find((child) => child.path === current);
    if (!node || index === segments.length - 1) return node;
    if (node.kind !== "group") return undefined;
    children = (await source.listGroup(node.path, signal)).children;
  }
  return undefined;
}

function defaultHeatmapAxes(info: DatasetInfo): {
  readonly rowAxis: number;
  readonly colAxis: number;
  readonly outerAxes: readonly number[];
} {
  const n = info.shape.length;
  const [rowAxis, colAxis] = info.order === "F" ? [0, 1] : [n - 2, n - 1];
  const outerAxes = info.shape
    .map((_, axis) => axis)
    .filter((axis) => axis !== rowAxis && axis !== colAxis);
  return { rowAxis, colAxis, outerAxes };
}

function isRenderableDataset(info: DatasetInfo): boolean {
  return info.isNumeric && info.shape.length >= 2 && info.totalElements > 0;
}

async function findFirstRenderableDataset(
  source: ScientificDataSource,
  signal?: AbortSignal,
): Promise<DatasetInfo | undefined> {
  let visitedNodes = 0;
  let visitedGroups = 0;

  const visit = async (children: readonly TreeNode[]): Promise<DatasetInfo | undefined> => {
    for (const child of children) {
      if (signal?.aborted) throw abortError();
      if (visitedNodes >= MAX_TREE_NODES) return undefined;
      visitedNodes += 1;

      if (child.kind === "dataset") {
        if ((child.shape?.length ?? 0) >= 2 && totalElementsOf(child.shape ?? []) > 0) {
          const info = await source.inspectDataset(child.path, signal);
          if (isRenderableDataset(info)) return info;
        }
        continue;
      }

      if (child.kind === "group" && child.hasChildren !== false && visitedGroups < MAX_TREE_GROUPS) {
        visitedGroups += 1;
        const group = await source.listGroup(child.path, signal);
        const found = await visit(group.children);
        if (found) return found;
      }
    }
    return undefined;
  };

  return visit(source.summary.rootChildren);
}

export type ResolvedHeatmapTarget = {
  readonly info: DatasetInfo;
  readonly rowAxis: number;
  readonly colAxis: number;
  readonly fixedIndices: number[];
};

/**
 * Resolves a heatmap render target:
 * - omitted -> first 2D+ numeric non-empty dataset in tree order (slice 0)
 * - `dataset:/path` or `/path` -> that dataset (slice 0 along outer axes)
 * - `dataset:/path:<i0>[,<i1>,...]` or `/path:<i0>[,<i1>,...]` -> specific outer-axis slice
 */
export async function resolveHeatmapTarget(
  source: ScientificDataSource,
  target: string | undefined,
  signal?: AbortSignal,
): Promise<ResolvedHeatmapTarget> {
  if (signal?.aborted) throw abortError();

  if (target === undefined) {
    const info = await findFirstRenderableDataset(source, signal);
    if (!info) {
      throw new AgentError(
        "target-not-found",
        "This scientific data container has no 2D+ numeric dataset to render.",
        { pluginId: PLUGIN_ID },
      );
    }
    const { rowAxis, colAxis } = defaultHeatmapAxes(info);
    return { info, rowAxis, colAxis, fixedIndices: info.shape.map(() => 0) };
  }

  if (!target || target === "summary" || target.startsWith("group:")) {
    throw new AgentError(
      "target-not-found",
      `Scientific data heatmap target must be a 2D+ numeric dataset: "${target}".`,
      { pluginId: PLUGIN_ID },
    );
  }

  const stripped = target.startsWith("dataset:") ? target.slice("dataset:".length) : target;
  const normalized = stripped.startsWith("/") ? stripped : `/${stripped}`;

  let node = await findNode(source, normalized, signal);
  let sliceIndices: number[] = [];

  if (!node) {
    const sliceMatch = /^(\/.*):(\d+(?:,\d+)*)$/.exec(normalized);
    if (sliceMatch) {
      node = await findNode(source, sliceMatch[1], signal);
      if (node) {
        sliceIndices = sliceMatch[2].split(",").map((part) => Number.parseInt(part, 10));
      }
    }
  }

  if (!node || node.kind !== "dataset") {
    throw new AgentError(
      "target-not-found",
      `Scientific data dataset target not found: "${target}".`,
      { pluginId: PLUGIN_ID },
    );
  }

  const info = await source.inspectDataset(node.path, signal);
  if (!isRenderableDataset(info)) {
    throw new AgentError(
      "target-not-found",
      `Dataset "${info.path}" (${info.dtype} [${info.shape.join(" × ")}]) cannot be rendered as a 2D numeric heatmap.`,
      { pluginId: PLUGIN_ID },
    );
  }

  const { rowAxis, colAxis, outerAxes } = defaultHeatmapAxes(info);
  const fixedIndices = info.shape.map(() => 0);

  if (sliceIndices.length > outerAxes.length) {
    throw new AgentError(
      "target-not-found",
      `Target "${target}" specifies ${sliceIndices.length} slice index(es), but dataset "${info.path}" has only ${outerAxes.length} outer axis(es).`,
      { pluginId: PLUGIN_ID },
    );
  }

  for (let i = 0; i < sliceIndices.length; i += 1) {
    const axis = outerAxes[i];
    const idx = sliceIndices[i];
    if (!Number.isSafeInteger(idx) || idx < 0 || idx >= info.shape[axis]) {
      throw new AgentError(
        "target-not-found",
        `Slice index ${idx} is out of range for axis ${axis} (size ${info.shape[axis]}) of "${info.path}".`,
        { pluginId: PLUGIN_ID },
      );
    }
    fixedIndices[axis] = idx;
  }

  return { info, rowAxis, colAxis, fixedIndices };
}

export async function renderDatasetHeatmap(
  source: ScientificDataSource,
  params: {
    readonly target?: string;
    readonly maxDimension: number;
    readonly colormap?: ColormapName;
    readonly scaleMode?: ScaleMode;
    readonly signal?: AbortSignal;
  },
): Promise<RgbaImage> {
  if (!Number.isFinite(params.maxDimension) || params.maxDimension < 1) {
    throw new AgentError(
      "invalid-argument",
      `maxDimension must be a positive number, received ${params.maxDimension}.`,
      { pluginId: PLUGIN_ID },
    );
  }
  if (params.signal?.aborted) throw abortError();

  const resolved = await resolveHeatmapTarget(source, params.target, params.signal);
  if (params.signal?.aborted) throw abortError();

  const heatmap = await source.readHeatmap(
    {
      path: resolved.info.path,
      fixedIndices: resolved.fixedIndices,
      rowAxis: resolved.rowAxis,
      colAxis: resolved.colAxis,
      maxDim: Math.min(Math.floor(params.maxDimension), 512),
    },
    params.signal,
  );
  if (params.signal?.aborted) throw abortError();

  return renderHeatmapRgba(heatmap, {
    colormap: params.colormap,
    scaleMode: params.scaleMode,
    maxDimension: params.maxDimension,
  });
}

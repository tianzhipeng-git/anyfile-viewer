import { el } from "@anyfile/viewer-ui";
import { HEATMAP_PALETTES, sampleStops } from "@anyfile/viewer-rendering/colormap";
import type { ScientificCopy } from "./copy";
import { computeRange, renderHeatmapRgba, type ColormapName, type ScaleMode } from "./heatmap-render";
import { formatScalarValue, type HeatmapResult } from "./types";

export type { ColormapName, ScaleMode } from "./heatmap-render";

function renderColorbar(canvas: HTMLCanvasElement, colormap: ColormapName) {
  canvas.width = 160;
  canvas.height = 12;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const palette = HEATMAP_PALETTES[colormap];
  const img = ctx.createImageData(canvas.width, canvas.height);
  for (let x = 0; x < canvas.width; x += 1) {
    const [r, g, b] = sampleStops(palette, x / (canvas.width - 1));
    for (let y = 0; y < canvas.height; y += 1) {
      const off = (y * canvas.width + x) * 4;
      img.data[off] = r;
      img.data[off + 1] = g;
      img.data[off + 2] = b;
      img.data[off + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

export function createHeatmapView(
  result: HeatmapResult,
  copy: ScientificCopy,
  initialColormap: ColormapName = "viridis",
  initialScale: ScaleMode = "full",
): { readonly element: HTMLElement; dispose(): void } {
  const root = el("div", "anyfile-sci__heatmap");
  if (result.finiteCount === 0) {
    root.append(el("p", "anyfile-inspector__muted", copy.heatmapNoFinite));
    return { element: root, dispose() {} };
  }

  let colormap: ColormapName = initialColormap;
  let scaleMode: ScaleMode = initialScale;

  const controls = el("div", "anyfile-sci__heatmap-bar");
  const cmapSelect = el("select", "anyfile-sci__select");
  cmapSelect.setAttribute("aria-label", copy.colormapLabel);
  for (const name of ["viridis", "inferno", "coolwarm", "grayscale"] as const) {
    const opt = el("option", undefined, name);
    opt.value = name;
    cmapSelect.append(opt);
  }
  cmapSelect.value = colormap;

  const scaleSelect = el("select", "anyfile-sci__select");
  scaleSelect.setAttribute("aria-label", copy.rangeLabel);
  const optFull = el("option", undefined, copy.rangeAuto);
  optFull.value = "full";
  const optClip = el("option", undefined, copy.rangeClipped);
  optClip.value = "clipped";
  scaleSelect.append(optFull, optClip);
  scaleSelect.value = scaleMode;

  const metaNote = el(
    "span",
    "anyfile-inspector__muted",
    copy.downsampledNote(result.strideRow, result.strideCol, result.width, result.height),
  );
  controls.append(
    el("label", "anyfile-sci__field", el("span", undefined, copy.colormapLabel), cmapSelect),
    el("label", "anyfile-sci__field", el("span", undefined, copy.rangeLabel), scaleSelect),
    metaNote,
  );

  const canvasWrap = el("div", "anyfile-sci__canvas-wrap");
  const canvas = el("canvas", "anyfile-sci__canvas");
  canvas.width = result.width;
  canvas.height = result.height;
  canvasWrap.append(canvas);

  const legend = el("div", "anyfile-sci__legend");
  const minLabel = el("span", "anyfile-sci__mono");
  const colorbar = el("canvas", "anyfile-sci__colorbar");
  const maxLabel = el("span", "anyfile-sci__mono");
  const hoverLabel = el("span", "anyfile-sci__hover anyfile-sci__mono", copy.heatmapHint);
  legend.append(minLabel, colorbar, maxLabel, hoverLabel);

  const draw = () => {
    const { lo, hi } = computeRange(result, scaleMode);
    minLabel.textContent = formatScalarValue(lo);
    maxLabel.textContent = formatScalarValue(hi);
    renderColorbar(colorbar, colormap);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const rgba = renderHeatmapRgba(result, { colormap, scaleMode });
    const img = ctx.createImageData(rgba.width, rgba.height);
    img.data.set(rgba.data);
    ctx.putImageData(img, 0, 0);
  };

  const onCmapChange = () => {
    colormap = cmapSelect.value as ColormapName;
    draw();
  };
  const onScaleChange = () => {
    scaleMode = scaleSelect.value as ScaleMode;
    draw();
  };
  const onMouseMove = (event: MouseEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(result.width - 1, Math.floor(((event.clientX - rect.left) / rect.width) * result.width)));
    const y = Math.max(0, Math.min(result.height - 1, Math.floor(((event.clientY - rect.top) / rect.height) * result.height)));
    const val = result.data[y * result.width + x];
    hoverLabel.textContent = copy.heatmapHover(y * result.strideRow, x * result.strideCol, formatScalarValue(val));
  };
  const onMouseLeave = () => {
    hoverLabel.textContent = copy.heatmapHint;
  };

  cmapSelect.addEventListener("change", onCmapChange);
  scaleSelect.addEventListener("change", onScaleChange);
  canvas.addEventListener("mousemove", onMouseMove);
  canvas.addEventListener("mouseleave", onMouseLeave);
  draw();

  root.append(controls, canvasWrap, legend);
  return {
    element: root,
    dispose() {
      cmapSelect.removeEventListener("change", onCmapChange);
      scaleSelect.removeEventListener("change", onScaleChange);
      canvas.removeEventListener("mousemove", onMouseMove);
      canvas.removeEventListener("mouseleave", onMouseLeave);
    },
  };
}

import { selectMessages, type Locale } from "@anyfile/viewer-protocol";

import type { PhotoshopDocumentInfo, PhotoshopLayerSummary } from "./types";

export interface PhotoshopElements {
  readonly root: HTMLDivElement;
  readonly viewport: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  readonly zoomValue: HTMLOutputElement;
  readonly rotateLeft: HTMLButtonElement;
  readonly rotateRight: HTMLButtonElement;
  readonly zoomIn: HTMLButtonElement;
  readonly zoomOut: HTMLButtonElement;
  readonly fit: HTMLButtonElement;
  readonly actual: HTMLButtonElement;
}

const MAX_RENDERED_LAYERS = 2000;

const styles = `
  .anyfile-photoshop-viewer{box-sizing:border-box;display:flex;height:100%;min-height:0;width:100%;flex-direction:column;overflow:hidden;background:var(--viewer-background,#fff);color:var(--viewer-foreground,#111);font-family:var(--viewer-font-family,system-ui)}
  .anyfile-photoshop-viewer__toolbar{display:flex;min-height:48px;flex:none;align-items:center;gap:8px;overflow-x:auto;padding:8px 12px;border-bottom:1px solid var(--viewer-border,#ddd);font-size:13px}
  .anyfile-photoshop-viewer__identity{min-width:120px;margin-right:auto;overflow:hidden}.anyfile-photoshop-viewer__name{display:block;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.anyfile-photoshop-viewer__meta{display:block;margin-top:2px;color:color-mix(in srgb,var(--viewer-foreground,#111) 58%,transparent);font-size:11px;white-space:nowrap}
  .anyfile-photoshop-viewer__controls{display:flex;align-items:center;gap:6px;white-space:nowrap}.anyfile-photoshop-viewer button{height:32px;min-width:32px;border:1px solid var(--viewer-border,#ddd);border-radius:7px;background:var(--viewer-background,#fff);color:inherit;padding:0 9px;font:inherit}.anyfile-photoshop-viewer button:focus-visible{outline:2px solid var(--viewer-accent,#2563eb);outline-offset:1px}.anyfile-photoshop-viewer__zoom{display:inline-block;width:48px;text-align:center}
  .anyfile-photoshop-viewer__body{display:flex;min-height:0;flex:1}
  .anyfile-photoshop-viewer__viewport{position:relative;min-height:0;min-width:0;flex:1;overflow:hidden;overscroll-behavior:contain;background:repeating-conic-gradient(#e7e9ec 0 25%,#f7f8f9 0 50%) 50%/20px 20px;touch-action:none;cursor:grab;user-select:none}.anyfile-photoshop-viewer__viewport[data-dragging=true]{cursor:grabbing}.anyfile-photoshop-viewer__canvas{display:block;width:100%;height:100%}
  .anyfile-photoshop-viewer__layers{flex:none;width:min(34vw,320px);min-width:200px;overflow:auto;border-left:1px solid var(--viewer-border,#ddd);padding:6px 0;font-size:12px;background:var(--viewer-surface,transparent)}
  .anyfile-photoshop-viewer__layers-title{position:sticky;top:0;z-index:1;margin:0;padding:6px 12px;font-weight:600;background:var(--viewer-background,#fff);border-bottom:1px solid var(--viewer-border,#ddd)}
  .anyfile-photoshop-viewer__tree{margin:0;padding:0;list-style:none}
  .anyfile-photoshop-viewer__row{display:flex;align-items:center;gap:6px;padding:3px 12px 3px 0;white-space:nowrap}
  .anyfile-photoshop-viewer__row[data-hidden=true]{opacity:.45}
  .anyfile-photoshop-viewer__glyph{flex:none;width:14px;text-align:center;color:color-mix(in srgb,var(--viewer-foreground,#111) 55%,transparent)}
  .anyfile-photoshop-viewer__vis{flex:none;font-size:10px;color:color-mix(in srgb,var(--viewer-foreground,#111) 55%,transparent)}
  .anyfile-photoshop-viewer__label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
  .anyfile-photoshop-viewer__layer-meta{flex:none;margin-left:auto;color:color-mix(in srgb,var(--viewer-foreground,#111) 58%,transparent);font-size:11px}
  .anyfile-photoshop-viewer__empty,.anyfile-photoshop-viewer__truncated{margin:0;padding:8px 12px;color:color-mix(in srgb,var(--viewer-foreground,#111) 58%,transparent)}
  @media(max-width:720px){.anyfile-photoshop-viewer__toolbar{align-items:flex-start;flex-wrap:wrap}.anyfile-photoshop-viewer__identity{width:100%}.anyfile-photoshop-viewer__name{max-width:100%}.anyfile-photoshop-viewer__body{flex-direction:column}.anyfile-photoshop-viewer__layers{width:auto;max-height:38%;border-left:0;border-top:1px solid var(--viewer-border,#ddd)}}
`;

function button(label: string, text: string) {
  const element = document.createElement("button");
  element.type = "button";
  element.setAttribute("aria-label", label);
  element.title = label;
  element.textContent = text;
  return element;
}

function layerBounds(layer: PhotoshopLayerSummary): string | undefined {
  if (
    layer.left === undefined ||
    layer.top === undefined ||
    layer.right === undefined ||
    layer.bottom === undefined
  ) return undefined;
  return `${layer.right - layer.left} × ${layer.bottom - layer.top} @ (${layer.left}, ${layer.top})`;
}

function renderLayerTree(
  layers: readonly PhotoshopLayerSummary[],
  into: HTMLElement,
  copy: { readonly visible: string; readonly hidden: string; readonly shownLayers: string },
): void {
  const rendered = layers.slice(0, MAX_RENDERED_LAYERS);
  const list = document.createElement("ul");
  list.className = "anyfile-photoshop-viewer__tree";
  for (const layer of rendered) {
    const item = document.createElement("li");
    const row = document.createElement("div");
    row.className = "anyfile-photoshop-viewer__row";
    row.dataset.hidden = String(!layer.visible);
    row.dataset.kind = layer.isGroup ? "group" : layer.text ? "text" : "layer";
    row.style.paddingLeft = `${12 + Math.max(0, layer.depth) * 14}px`;

    const kind = document.createElement("span");
    kind.className = "anyfile-photoshop-viewer__glyph";
    kind.setAttribute("aria-hidden", "true");
    kind.textContent = layer.isGroup ? "▸" : layer.text ? "T" : "·";

    const vis = document.createElement("span");
    vis.className = "anyfile-photoshop-viewer__vis";
    vis.setAttribute("role", "img");
    vis.setAttribute("aria-label", layer.visible ? copy.visible : copy.hidden);
    vis.textContent = layer.visible ? "●" : "○";

    const label = document.createElement("span");
    label.className = "anyfile-photoshop-viewer__label";
    label.textContent = layer.name;
    label.title = layer.name;

    const meta = document.createElement("span");
    meta.className = "anyfile-photoshop-viewer__layer-meta";
    const metaParts = [`${Math.round(layer.opacity * 100)}%`];
    if (layer.blendMode) metaParts.push(layer.blendMode);
    meta.textContent = metaParts.join(" · ");

    const bounds = layerBounds(layer);
    const text = layer.text ? layer.text.replace(/\s+/g, " ").slice(0, 120) : undefined;
    row.title = [
      layer.name,
      layer.visible ? copy.visible : copy.hidden,
      meta.textContent,
      bounds,
      text ? `“${text}”` : undefined,
    ].filter(Boolean).join(" · ");
    row.append(kind, vis, label, meta);
    item.append(row);
    list.append(item);
  }
  into.append(list);
  if (layers.length > rendered.length) {
    const note = document.createElement("p");
    note.className = "anyfile-photoshop-viewer__truncated";
    note.textContent = copy.shownLayers
      .replace("{shown}", String(rendered.length))
      .replace("{total}", String(layers.length));
    into.append(note);
  }
}

export function createPhotoshopElements(
  fileName: string,
  info: PhotoshopDocumentInfo,
  layers: readonly PhotoshopLayerSummary[],
  locale: Locale,
): PhotoshopElements {
  const copy = selectMessages(locale, {
    en: {
      layers: "layers", visible: "visible", hidden: "hidden", preview: "preview",
      zoomOut: "Zoom out", zoomIn: "Zoom in", fit: "Fit", actual: "Actual size", rotateLeft: "Rotate left", rotateRight: "Rotate right",
      canvas: "Photoshop composite preview, draggable and zoomable", layersPane: "Layer tree",
      noLayers: "No individual layers (flattened composite)",
      shownLayers: "Showing the first {shown} of {total} layers",
    },
    "zh-CN": {
      layers: "图层", visible: "可见", hidden: "隐藏", preview: "预览",
      zoomOut: "缩小", zoomIn: "放大", fit: "适合窗口", actual: "实际大小", rotateLeft: "向左旋转", rotateRight: "向右旋转",
      canvas: "Photoshop 合成图预览，可拖动和缩放", layersPane: "图层结构",
      noLayers: "无单独图层（已拼合）",
      shownLayers: "仅显示前 {shown} 个图层，共 {total} 个",
    },
  });
  const root = document.createElement("div"); root.className = "anyfile-photoshop-viewer";
  const style = document.createElement("style"); style.textContent = styles;
  const toolbar = document.createElement("div"); toolbar.className = "anyfile-photoshop-viewer__toolbar"; toolbar.setAttribute("role", "toolbar");
  const identity = document.createElement("div"); identity.className = "anyfile-photoshop-viewer__identity";
  const name = document.createElement("strong"); name.className = "anyfile-photoshop-viewer__name"; name.textContent = fileName; name.title = fileName;
  const metadata = document.createElement("span"); metadata.className = "anyfile-photoshop-viewer__meta";
  const metaParts = [
    `${info.width} × ${info.height}`,
    ...(info.previewWidth && info.previewHeight ? [`${copy.preview} ${info.previewWidth} × ${info.previewHeight}`] : []),
    `${info.depth} bit`,
    info.colorMode,
    `${info.layerCount} ${copy.layers}`,
    `${info.visibleLayerCount} ${copy.visible}`,
  ];
  metadata.textContent = metaParts.join(" · ");
  identity.append(name, metadata);
  const controls = document.createElement("div"); controls.className = "anyfile-photoshop-viewer__controls";
  const zoomOut = button(copy.zoomOut, "−"); const zoomValue = document.createElement("output"); zoomValue.className = "anyfile-photoshop-viewer__zoom"; zoomValue.setAttribute("aria-live", "polite");
  const zoomIn = button(copy.zoomIn, "+"); const fit = button(copy.fit, copy.fit); const actual = button(copy.actual, "1:1"); const rotateLeft = button(copy.rotateLeft, "↺"); const rotateRight = button(copy.rotateRight, "↻");
  controls.append(zoomOut, zoomValue, zoomIn, fit, actual, rotateLeft, rotateRight);
  const body = document.createElement("div"); body.className = "anyfile-photoshop-viewer__body";
  const viewport = document.createElement("div"); viewport.className = "anyfile-photoshop-viewer__viewport"; viewport.tabIndex = 0; viewport.setAttribute("aria-label", copy.canvas);
  const canvas = document.createElement("canvas"); canvas.className = "anyfile-photoshop-viewer__canvas"; viewport.append(canvas);
  const layersPane = document.createElement("aside"); layersPane.className = "anyfile-photoshop-viewer__layers"; layersPane.setAttribute("aria-label", copy.layersPane);
  const layersTitle = document.createElement("h2"); layersTitle.className = "anyfile-photoshop-viewer__layers-title"; layersTitle.textContent = copy.layersPane;
  layersPane.append(layersTitle);
  if (layers.length === 0) {
    const empty = document.createElement("p"); empty.className = "anyfile-photoshop-viewer__empty"; empty.textContent = copy.noLayers;
    layersPane.append(empty);
  } else {
    renderLayerTree(layers, layersPane, copy);
  }
  body.append(viewport, layersPane);
  toolbar.append(identity, controls); root.append(style, toolbar, body);
  return { root, viewport, canvas, zoomValue, rotateLeft, rotateRight, zoomIn, zoomOut, fit, actual };
}

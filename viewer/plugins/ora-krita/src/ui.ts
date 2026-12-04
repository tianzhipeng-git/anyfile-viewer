import { selectMessages, type Locale } from "@anyfile/viewer-protocol";

import type { LayerNode, LayerTree } from "./types";

export interface OraKritaCopy {
  readonly layers: string;
  readonly visible: string;
  readonly hidden: string;
  readonly zoomIn: string;
  readonly zoomOut: string;
  readonly fit: string;
  readonly actual: string;
  readonly rotateLeft: string;
  readonly rotateRight: string;
  readonly canvas: string;
  readonly layersPane: string;
  readonly empty: string;
}

const copy = {
  en: {
    layers: "layers", visible: "visible", hidden: "hidden", zoomIn: "Zoom in", zoomOut: "Zoom out",
    fit: "Fit", actual: "Actual size", rotateLeft: "Rotate left", rotateRight: "Rotate right",
    canvas: "Layered image composite, draggable and zoomable", layersPane: "Layer stack", empty: "No layers",
  },
  "zh-CN": {
    layers: "图层", visible: "可见", hidden: "隐藏", zoomIn: "放大", zoomOut: "缩小",
    fit: "适合窗口", actual: "实际大小", rotateLeft: "向左旋转", rotateRight: "向右旋转",
    canvas: "分层图像合成图，可拖动与缩放", layersPane: "图层结构", empty: "无图层",
  },
};

export function oraKritaCopy(locale: Locale): OraKritaCopy {
  return selectMessages(locale, copy);
}

export interface OraKritaElements {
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
  readonly metadata: HTMLSpanElement;
}

const styles = `
  .anyfile-ora-krita{box-sizing:border-box;display:flex;height:100%;min-height:0;width:100%;flex-direction:column;overflow:hidden;background:var(--viewer-background,#fff);color:var(--viewer-foreground,#111);font-family:var(--viewer-font-family,system-ui)}
  .anyfile-ora-krita__toolbar{display:flex;min-height:48px;flex:none;align-items:center;gap:8px;overflow-x:auto;padding:8px 12px;border-bottom:1px solid var(--viewer-border,#ddd);font-size:13px}
  .anyfile-ora-krita__identity{min-width:120px;margin-right:auto;overflow:hidden}
  .anyfile-ora-krita__name{display:block;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .anyfile-ora-krita__meta{display:block;margin-top:2px;color:color-mix(in srgb,var(--viewer-foreground,#111) 58%,transparent);font-size:11px;white-space:nowrap}
  .anyfile-ora-krita__controls{display:flex;align-items:center;gap:6px;white-space:nowrap}
  .anyfile-ora-krita button{height:32px;min-width:32px;border:1px solid var(--viewer-border,#ddd);border-radius:7px;background:var(--viewer-background,#fff);color:inherit;padding:0 9px;font:inherit}
  .anyfile-ora-krita button:focus-visible{outline:2px solid var(--viewer-accent,#2563eb);outline-offset:1px}
  .anyfile-ora-krita__zoom{display:inline-block;width:48px;text-align:center}
  .anyfile-ora-krita__body{display:flex;min-height:0;flex:1}
  .anyfile-ora-krita__viewport{position:relative;min-width:0;flex:1;overflow:hidden;overscroll-behavior:contain;background:repeating-conic-gradient(#e7e9ec 0 25%,#f7f8f9 0 50%) 50%/20px 20px;touch-action:none;cursor:grab;user-select:none}
  .anyfile-ora-krita__viewport[data-dragging=true]{cursor:grabbing}
  .anyfile-ora-krita__canvas{display:block;width:100%;height:100%}
  .anyfile-ora-krita__layers{flex:none;width:min(34vw,320px);min-width:200px;overflow:auto;border-left:1px solid var(--viewer-border,#ddd);padding:6px 0;font-size:12px;background:var(--viewer-surface,transparent)}
  .anyfile-ora-krita__layers-title{position:sticky;top:0;margin:0;padding:6px 12px;font-weight:600;background:var(--viewer-background,#fff);border-bottom:1px solid var(--viewer-border,#ddd)}
  .anyfile-ora-krita__tree,.anyfile-ora-krita__tree ul{margin:0;padding:0;list-style:none}
  .anyfile-ora-krita__tree ul{padding-left:14px}
  .anyfile-ora-krita__row{display:flex;align-items:center;gap:6px;padding:3px 12px;white-space:nowrap}
  .anyfile-ora-krita__row[data-hidden=true]{opacity:.45}
  .anyfile-ora-krita__glyph{flex:none;width:14px;text-align:center;color:color-mix(in srgb,var(--viewer-foreground,#111) 55%,transparent)}
  .anyfile-ora-krita__label{overflow:hidden;text-overflow:ellipsis}
  .anyfile-ora-krita__empty{padding:8px 12px;color:color-mix(in srgb,var(--viewer-foreground,#111) 55%,transparent)}
  @media(max-width:720px){.anyfile-ora-krita__body{flex-direction:column}.anyfile-ora-krita__layers{width:auto;max-height:38%;border-left:0;border-top:1px solid var(--viewer-border,#ddd)}}
`;

function button(label: string, text: string) {
  const element = document.createElement("button");
  element.type = "button";
  element.setAttribute("aria-label", label);
  element.title = label;
  element.textContent = text;
  return element;
}

function renderTree(nodes: readonly LayerNode[], into: HTMLElement) {
  const list = document.createElement("ul");
  list.className = "anyfile-ora-krita__tree";
  for (const node of nodes) {
    const item = document.createElement("li");
    const row = document.createElement("div");
    row.className = "anyfile-ora-krita__row";
    row.dataset.hidden = node.visible ? "false" : "true";
    row.title = `${node.name} — ${Math.round(node.opacity * 100)}%${node.blendMode ? ` · ${node.blendMode}` : ""}`;
    const glyph = document.createElement("span");
    glyph.className = "anyfile-ora-krita__glyph";
    glyph.setAttribute("aria-hidden", "true");
    glyph.textContent = node.kind === "group" ? "▸" : "·";
    const label = document.createElement("span");
    label.className = "anyfile-ora-krita__label";
    label.textContent = node.name;
    row.append(glyph, label);
    item.append(row);
    if (node.children) {
      const nested = document.createElement("div");
      renderTree(node.children, nested);
      item.append(nested);
    }
    list.append(item);
  }
  into.append(list);
}

export function createOraKritaElements(
  fileName: string,
  tree: LayerTree,
  summary: { total: number; visible: number },
  locale: Locale,
): OraKritaElements {
  const t = oraKritaCopy(locale);
  const root = document.createElement("div");
  root.className = "anyfile-ora-krita";
  const style = document.createElement("style");
  style.textContent = styles;

  const toolbar = document.createElement("div");
  toolbar.className = "anyfile-ora-krita__toolbar";
  toolbar.setAttribute("role", "toolbar");
  const identity = document.createElement("div");
  identity.className = "anyfile-ora-krita__identity";
  const name = document.createElement("strong");
  name.className = "anyfile-ora-krita__name";
  name.textContent = fileName;
  name.title = fileName;
  const metadata = document.createElement("span");
  metadata.className = "anyfile-ora-krita__meta";
  metadata.textContent = [
    tree.width && tree.height ? `${tree.width} × ${tree.height}` : "",
    tree.format === "ora" ? "OpenRaster" : "Krita",
    `${summary.total} ${t.layers}`,
    `${summary.visible} ${t.visible}`,
  ].filter(Boolean).join(" · ");
  identity.append(name, metadata);

  const controls = document.createElement("div");
  controls.className = "anyfile-ora-krita__controls";
  const zoomOut = button(t.zoomOut, "−");
  const zoomValue = document.createElement("output");
  zoomValue.className = "anyfile-ora-krita__zoom";
  zoomValue.setAttribute("aria-live", "polite");
  const zoomIn = button(t.zoomIn, "+");
  const fit = button(t.fit, t.fit);
  const actual = button(t.actual, "1:1");
  const rotateLeft = button(t.rotateLeft, "↺");
  const rotateRight = button(t.rotateRight, "↻");
  controls.append(zoomOut, zoomValue, zoomIn, fit, actual, rotateLeft, rotateRight);
  toolbar.append(identity, controls);

  const body = document.createElement("div");
  body.className = "anyfile-ora-krita__body";
  const viewport = document.createElement("div");
  viewport.className = "anyfile-ora-krita__viewport";
  viewport.tabIndex = 0;
  viewport.setAttribute("aria-label", t.canvas);
  const canvas = document.createElement("canvas");
  canvas.className = "anyfile-ora-krita__canvas";
  viewport.append(canvas);

  const layers = document.createElement("div");
  layers.className = "anyfile-ora-krita__layers";
  layers.setAttribute("aria-label", t.layersPane);
  const title = document.createElement("h2");
  title.className = "anyfile-ora-krita__layers-title";
  title.textContent = t.layersPane;
  layers.append(title);
  if (tree.layers.length === 0) {
    const empty = document.createElement("p");
    empty.className = "anyfile-ora-krita__empty";
    empty.textContent = t.empty;
    layers.append(empty);
  } else {
    renderTree(tree.layers, layers);
  }

  body.append(viewport, layers);
  root.append(style, toolbar, body);
  return { root, viewport, canvas, zoomValue, rotateLeft, rotateRight, zoomIn, zoomOut, fit, actual, metadata };
}

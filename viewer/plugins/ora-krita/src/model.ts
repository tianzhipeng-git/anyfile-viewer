import { parseXmlDocument } from "@anyfile/runtime-assets/xml";

import { countLayers, type LayerNode, type LayerTree } from "./types";

export class LayerTreeError extends Error {}

/** Depth-first, namespace-agnostic walk over direct child elements with a given local name. */
function childElements(element: Element, localName: string): Element[] {
  const out: Element[] = [];
  for (const child of Array.from(element.children)) {
    if (child.localName === localName) out.push(child);
  }
  return out;
}

function firstChild(element: Element, localName: string): Element | undefined {
  for (const child of Array.from(element.children)) {
    if (child.localName === localName) return child;
  }
  return undefined;
}

function floatAttr(element: Element, name: string, fallback: number): number {
  const raw = element.getAttribute(name);
  if (raw === null) return fallback;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : fallback;
}

function intAttr(element: Element, name: string, fallback: number): number {
  const raw = element.getAttribute(name);
  if (raw === null) return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? value : fallback;
}

/** ORA uses `visibility="visible|hidden"`; KRA uses `visible="0|1"`. */
function isVisible(element: Element): boolean {
  const visibility = element.getAttribute("visibility");
  if (visibility !== null) return visibility !== "hidden";
  const visible = element.getAttribute("visible");
  if (visible !== null) return visible !== "0";
  return true;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

const MAX_DEPTH = 64;

function parseOraStack(stack: Element, depth: number): LayerNode[] {
  if (depth > MAX_DEPTH) throw new LayerTreeError("Layer tree is too deep.");
  const nodes: LayerNode[] = [];
  for (const child of Array.from(stack.children)) {
    if (child.localName === "layer") {
      nodes.push({
        name: child.getAttribute("name")?.trim() || child.getAttribute("src")?.trim() || "Layer",
        visible: isVisible(child),
        opacity: clamp01(floatAttr(child, "opacity", 1)),
        blendMode: child.getAttribute("composite-op")?.trim() || undefined,
        kind: "layer",
      });
    } else if (child.localName === "stack") {
      nodes.push({
        name: child.getAttribute("name")?.trim() || "Group",
        visible: isVisible(child),
        opacity: clamp01(floatAttr(child, "opacity", 1)),
        blendMode: child.getAttribute("composite-op")?.trim() || undefined,
        kind: "group",
        children: parseOraStack(child, depth + 1),
      });
    }
  }
  return nodes;
}

function parseKraLayers(container: Element, depth: number): LayerNode[] {
  if (depth > MAX_DEPTH) throw new LayerTreeError("Layer tree is too deep.");
  return childElements(container, "layer").map((layer): LayerNode => {
    const nodeType = layer.getAttribute("nodetype") ?? "";
    const group = nodeType === "grouplayer";
    const opacityByte = intAttr(layer, "opacity", 255);
    return {
      name: layer.getAttribute("name")?.trim() || "Layer",
      visible: isVisible(layer),
      opacity: clamp01(opacityByte / 255),
      blendMode: layer.getAttribute("compositeop")?.trim() || undefined,
      kind: group ? "group" : "layer",
      children: group ? parseKraLayers(firstChild(layer, "layers") ?? layer, depth + 1) : undefined,
    };
  });
}

/** Parses a Krita `maindoc.xml` into a normalized layer tree. */
export function parseKritaMaindoc(xml: string): LayerTree {
  const doc = parseXmlDocument(xml);
  const image = doc.documentElement.localName === "IMAGE"
    ? doc.documentElement
    : childElements(doc.documentElement, "IMAGE")[0];
  if (!image) throw new LayerTreeError("Krita document has no IMAGE element.");
  const width = intAttr(image, "width", 0);
  const height = intAttr(image, "height", 0);
  const layersContainer = firstChild(image, "layers");
  const layers = layersContainer ? parseKraLayers(layersContainer, 0) : [];
  return { format: "kra", width, height, layers };
}

/** Parses an OpenRaster `stack.xml` into a normalized layer tree. */
export function parseOraStackXml(xml: string): LayerTree {
  const doc = parseXmlDocument(xml);
  const image = doc.documentElement.localName === "image"
    ? doc.documentElement
    : childElements(doc.documentElement, "image")[0];
  if (!image) throw new LayerTreeError("OpenRaster document has no image element.");
  const width = intAttr(image, "w", 0);
  const height = intAttr(image, "h", 0);
  const stack = firstChild(image, "stack");
  const layers = stack ? parseOraStack(stack, 0) : [];
  return { format: "ora", width, height, layers };
}

export function summarize(tree: LayerTree) {
  return countLayers(tree.layers);
}

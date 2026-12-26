import { attrByLocalName, childElements, childrenByLocalName, firstChildByLocalName, localNameOf } from "./odf-package";

export interface OdfTextStyle {
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strike?: boolean;
  readonly monospace?: boolean;
  readonly superscript?: boolean;
  readonly subscript?: boolean;
}

export interface OdfStyleCatalog {
  readonly textStyles: ReadonlyMap<string, OdfTextStyle>;
  readonly listOrdered: ReadonlyMap<string, ReadonlyMap<number, boolean>>;
  readonly hiddenPageStyles: ReadonlySet<string>;
  readonly pageSize: string | null;
}

interface RawStyleNode {
  readonly parent?: string;
  readonly text: OdfTextStyle;
  readonly hiddenPage: boolean;
}

const MONOSPACE_HINTS = /(?:mono|courier|consolas|menlo|fira code|jetbrains|dejavu sans mono|liberation mono)/i;

function parseTextProps(props: Element | undefined): OdfTextStyle {
  if (!props) return {};
  const style: {
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strike?: boolean;
    monospace?: boolean;
    superscript?: boolean;
    subscript?: boolean;
  } = {};

  const weight = attrByLocalName(props, "font-weight")?.toLowerCase();
  if (weight === "bold" || (weight !== undefined && /^\d+$/.test(weight) && Number(weight) >= 600)) {
    style.bold = true;
  }
  const fontStyle = attrByLocalName(props, "font-style")?.toLowerCase();
  if (fontStyle === "italic" || fontStyle === "oblique") {
    style.italic = true;
  }
  const underline = attrByLocalName(props, "text-underline-style")?.toLowerCase();
  if (underline && underline !== "none") {
    style.underline = true;
  }
  const strike = attrByLocalName(props, "text-line-through-style")?.toLowerCase();
  if (strike && strike !== "none") {
    style.strike = true;
  }
  const fontName = attrByLocalName(props, "font-name") ?? attrByLocalName(props, "font-family") ?? "";
  if (MONOSPACE_HINTS.test(fontName)) {
    style.monospace = true;
  }
  const pos = attrByLocalName(props, "text-position")?.trim().toLowerCase();
  if (pos) {
    if (pos.startsWith("super") || /^[1-9]\d*%/.test(pos)) style.superscript = true;
    else if (pos.startsWith("sub") || /^-[1-9]\d*%/.test(pos)) style.subscript = true;
  }
  return style;
}

function collectStyleContainer(
  container: Element | undefined,
  rawStyles: Map<string, RawStyleNode>,
  listOrdered: Map<string, Map<number, boolean>>,
): string | null {
  if (!container) return null;
  let pageSize: string | null = null;

  for (const child of childElements(container)) {
    const name = localNameOf(child);
    if (name === "style") {
      const styleName = attrByLocalName(child, "name");
      if (!styleName) continue;
      const parent = attrByLocalName(child, "parent-style-name") ?? undefined;
      const textProps = firstChildByLocalName(child, "text-properties");
      const drawProps = firstChildByLocalName(child, "drawing-page-properties");
      const visibility = drawProps ? attrByLocalName(drawProps, "visibility")?.toLowerCase() : null;
      rawStyles.set(styleName, {
        parent,
        text: parseTextProps(textProps),
        hiddenPage: visibility === "hidden",
      });
    } else if (name === "list-style") {
      const listName = attrByLocalName(child, "name");
      if (!listName) continue;
      const levels = new Map<number, boolean>();
      for (const lvl of childElements(child)) {
        const lvlTag = localNameOf(lvl);
        if (lvlTag !== "list-level-style-number" && lvlTag !== "list-level-style-bullet") continue;
        const levelRaw = attrByLocalName(lvl, "level");
        const level = levelRaw && /^\d+$/.test(levelRaw) ? Number(levelRaw) : 1;
        levels.set(level, lvlTag === "list-level-style-number");
      }
      if (levels.size > 0) listOrdered.set(listName, levels);
    } else if (name === "page-layout" && pageSize === null) {
      const props = firstChildByLocalName(child, "page-layout-properties");
      const w = props ? attrByLocalName(props, "page-width")?.trim() : null;
      const h = props ? attrByLocalName(props, "page-height")?.trim() : null;
      if (w && h) pageSize = `${w} × ${h}`;
    }
  }
  return pageSize;
}

export function parseOdfStyles(stylesRoot: Element | null, contentRoot: Element): OdfStyleCatalog {
  const rawStyles = new Map<string, RawStyleNode>();
  const listOrdered = new Map<string, Map<number, boolean>>();
  let pageSize: string | null = null;

  if (stylesRoot) {
    const s1 = collectStyleContainer(firstChildByLocalName(stylesRoot, "styles"), rawStyles, listOrdered);
    const s2 = collectStyleContainer(firstChildByLocalName(stylesRoot, "automatic-styles"), rawStyles, listOrdered);
    pageSize = s2 ?? s1;
  }
  const s3 = collectStyleContainer(firstChildByLocalName(contentRoot, "automatic-styles"), rawStyles, listOrdered);
  if (!pageSize && s3) pageSize = s3;

  const textStyles = new Map<string, OdfTextStyle>();
  const hiddenPageStyles = new Set<string>();

  const resolveText = (name: string, seen = new Set<string>()): OdfTextStyle => {
    const cached = textStyles.get(name);
    if (cached) return cached;
    if (seen.has(name)) return {};
    seen.add(name);
    const raw = rawStyles.get(name);
    if (!raw) return {};
    const base = raw.parent ? resolveText(raw.parent, seen) : {};
    const merged: OdfTextStyle = {
      bold: raw.text.bold ?? base.bold,
      italic: raw.text.italic ?? base.italic,
      underline: raw.text.underline ?? base.underline,
      strike: raw.text.strike ?? base.strike,
      monospace: raw.text.monospace ?? base.monospace,
      superscript: raw.text.superscript ?? base.superscript,
      subscript: raw.text.subscript ?? base.subscript,
    };
    textStyles.set(name, merged);
    return merged;
  };

  for (const [name, raw] of rawStyles) {
    resolveText(name);
    if (raw.hiddenPage) hiddenPageStyles.add(name);
  }

  return { textStyles, listOrdered, hiddenPageStyles, pageSize };
}

export function extractMasterHeadersFooters(stylesRoot: Element | null): string[] {
  if (!stylesRoot) return [];
  const masterStyles = firstChildByLocalName(stylesRoot, "master-styles");
  if (!masterStyles) return [];
  const seen = new Set<string>();
  const items: string[] = [];

  for (const page of childrenByLocalName(masterStyles, "master-page")) {
    for (const child of childElements(page)) {
      const tag = localNameOf(child);
      if (tag !== "header" && tag !== "footer" && tag !== "header-left" && tag !== "footer-left") continue;
      const text = (child.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!text) continue;
      const label = tag.startsWith("header") ? `Header: ${text}` : `Footer: ${text}`;
      if (!seen.has(label)) {
        seen.add(label);
        items.push(label);
      }
    }
  }
  return items;
}

import { parseXmlDocument } from "@anyfile/runtime-assets/xml";

const SVG_NS = "http://www.w3.org/2000/svg";
const DEFAULT_MAX_SVG_LENGTH = 16 * 1024 * 1024;
const MAX_DIMENSION_PX = 32768;
const MAX_AREA_PX = 100_000_000;
const PRIMITIVES = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "image"]);

export type SvgPageErrorCode = "invalid-file" | "resource-limit";

export class SvgPageError extends Error {
  constructor(readonly code: SvgPageErrorCode) {
    super(code);
  }
}

export interface ParsedSvgPage {
  /** CSS pixel width at 96 DPI. */
  readonly widthPx: number;
  /** CSS pixel height at 96 DPI. */
  readonly heightPx: number;
  /** Physical width in inches (rounded to 2 decimals) when known. */
  readonly widthIn: number | null;
  /** Physical height in inches (rounded to 2 decimals) when known. */
  readonly heightIn: number | null;
  readonly groups: number;
  readonly elements: number;
  readonly texts: readonly string[];
}

function parseLengthPx(raw: string): { px: number; inches: number } | null {
  const match = /^(\d+(?:\.\d+)?)(in|pt|pc|cm|mm|px)?$/i.exec(raw.trim());
  if (!match) return null;
  const value = Number.parseFloat(match[1]!);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = (match[2] ?? "px").toLowerCase();
  const px =
    unit === "in" ? value * 96
    : unit === "pt" ? (value * 96) / 72
    : unit === "pc" ? value * 16
    : unit === "cm" ? (value * 96) / 2.54
    : unit === "mm" ? (value * 96) / 25.4
    : value;
  return { px, inches: Number((px / 96).toFixed(2)) };
}

function parseViewBoxPx(raw: string): { width: number; height: number } | null {
  const parts = raw.trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const width = parts[2]!;
  const height = parts[3]!;
  if (width <= 0 || height <= 0) return null;
  // librevenge viewBox coordinates are in points (72 dpi) when width/height are omitted
  return { width: (width * 96) / 72, height: (height * 96) / 72 };
}

/** Validates an SVG page emitted by a librevenge-based engine and extracts size & content summary. */
export function parseSvgPage(svg: string, maxLength = DEFAULT_MAX_SVG_LENGTH): ParsedSvgPage {
  if (svg.length > maxLength) throw new SvgPageError("resource-limit");
  const document = parseXmlDocument(svg, "image/svg+xml");
  const root = document.documentElement;
  if (
    !root ||
    root.localName !== "svg" ||
    (root.namespaceURI && root.namespaceURI !== SVG_NS) ||
    document.querySelector("parsererror")
  ) {
    throw new SvgPageError("invalid-file");
  }

  const wParsed = parseLengthPx(root.getAttribute("width") ?? "");
  const hParsed = parseLengthPx(root.getAttribute("height") ?? "");
  let widthPx: number;
  let heightPx: number;
  let widthIn: number | null;
  let heightIn: number | null;

  if (wParsed && hParsed) {
    widthPx = wParsed.px;
    heightPx = hParsed.px;
    widthIn = wParsed.inches;
    heightIn = hParsed.inches;
  } else {
    const vb = parseViewBoxPx(root.getAttribute("viewBox") ?? "");
    if (!vb) throw new SvgPageError("invalid-file");
    widthPx = vb.width;
    heightPx = vb.height;
    widthIn = Number((vb.width / 96).toFixed(2));
    heightIn = Number((vb.height / 96).toFixed(2));
  }

  if (!Number.isFinite(widthPx) || !Number.isFinite(heightPx) || widthPx <= 0 || heightPx <= 0) {
    throw new SvgPageError("invalid-file");
  }
  if (widthPx > MAX_DIMENSION_PX || heightPx > MAX_DIMENSION_PX || widthPx * heightPx > MAX_AREA_PX) {
    throw new SvgPageError("resource-limit");
  }

  const all = Array.from(root.getElementsByTagName("*"));
  let groups = 0;
  let elements = 0;
  const texts: string[] = [];

  for (const element of all) {
    const name = element.localName;
    if (name === "g") {
      groups++;
    } else if (PRIMITIVES.has(name) && !element.closest("defs")) {
      elements++;
    } else if (name === "text") {
      const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text) texts.push(text);
    }
  }

  return { widthPx, heightPx, widthIn, heightIn, groups, elements, texts };
}

export function formatPageInches(page: Pick<ParsedSvgPage, "widthIn" | "heightIn">): string {
  return page.widthIn && page.heightIn ? `${page.widthIn} × ${page.heightIn} in` : "unknown size";
}

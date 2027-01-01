import { AgentError, type CaptureImageOptions } from "@anyfile/viewer-protocol";
import { captureDomElementToPng, validateCaptureOptions } from "@anyfile/viewer-rendering/capture";

import type { OdfBlock, OdfDocument, OdfTextDocument } from "./odf-model";
import { renderBlock, renderSlideCard, styles, type OpenDocumentCopy } from "./ui";

const DEFAULT_DOCUMENT_WIDTH = 900;
const DEFAULT_SLIDE_WIDTH = 960;
const DEFAULT_SLIDE_HEIGHT = 540;
const CAPTURE_PADDING = 24;
const MIN_DOCUMENT_HEIGHT = 320;
const MAX_DOCUMENT_HEIGHT = 2400;

export type OpenDocumentCaptureTarget =
  | { readonly kind: "slide"; readonly index: number }
  | { readonly kind: "document" }
  | { readonly kind: "section"; readonly index: number };

/** A heading-delimited ODT section, numbered like the `./extract` `section:<n>` targets. */
export interface OdtCaptureSection {
  readonly index: number;
  readonly heading: OdfBlock;
  readonly blocks: readonly OdfBlock[];
}

export function odtCaptureSections(doc: OdfTextDocument): readonly OdtCaptureSection[] {
  const sections: Array<{ index: number; heading: OdfBlock; blocks: OdfBlock[] }> = [];
  for (const block of doc.blocks) {
    if (block.kind === "heading") {
      sections.push({ index: sections.length + 1, heading: block, blocks: [block] });
    } else {
      sections.at(-1)?.blocks.push(block);
    }
  }
  return sections;
}

export function resolveOpenDocumentCaptureTarget(
  doc: OdfDocument,
  target: string | undefined,
): OpenDocumentCaptureTarget {
  const trimmed = target?.trim() ?? "";
  if (doc.kind === "odp") {
    if (!trimmed) {
      if (doc.slides.length < 1) throw new AgentError("target-not-found", "Presentation contains no slides.");
      return { kind: "slide", index: 0 };
    }
    const match = /^(?:(?:slide|page):)?([1-9]\d*)$/.exec(trimmed);
    const index = Number(match?.[1] ?? Number.NaN);
    if (!(index >= 1 && index <= doc.slides.length)) {
      throw new AgentError("target-not-found", `OpenDocument slide target "${target}" is out of range (1..${doc.slides.length}).`);
    }
    return { kind: "slide", index: index - 1 };
  }
  if (!trimmed || trimmed === "document") return { kind: "document" };
  const match = /^(?:section:)?([1-9]\d*)$/.exec(trimmed);
  if (match) {
    const sections = odtCaptureSections(doc);
    const index = Number(match[1]);
    if (index >= 1 && index <= sections.length) return { kind: "section", index: index - 1 };
  }
  throw new AgentError("target-not-found", `OpenDocument target "${target}" not found.`);
}

const UNIT_PX: Record<string, number> = { px: 1, pt: 4 / 3, in: 96, cm: 37.795, mm: 3.7795 };

function parseLengthPx(value: string): number | null {
  const match = /^([\d.]+)\s*(px|pt|in|cm|mm)?$/i.exec(value.trim());
  if (!match) return null;
  const unit = (match[2] ?? "px").toLowerCase();
  const px = Number(match[1]) * UNIT_PX[unit]!;
  return Number.isFinite(px) && px > 0 ? px : null;
}

function parseSlideDimensions(pageSize: string | null): { readonly width: number; readonly height: number } {
  const [rawW, rawH] = pageSize ? pageSize.split(" × ") : [];
  const w = rawW ? parseLengthPx(rawW) : null;
  const h = rawH ? parseLengthPx(rawH) : null;
  if (!w || !h) return { width: DEFAULT_SLIDE_WIDTH, height: DEFAULT_SLIDE_HEIGHT };
  const scale = DEFAULT_SLIDE_WIDTH / Math.max(w, h);
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

function createDocumentCaptureBody(
  blocks: readonly OdfBlock[],
  images: ReadonlyMap<string, string>,
  copy: OpenDocumentCopy,
): HTMLElement {
  const sheet = document.createElement("article");
  sheet.className = "anyfile-odf__sheet";
  for (const block of blocks) sheet.append(renderBlock(block, images));
  if (blocks.length === 0) {
    const empty = document.createElement("p");
    empty.className = "anyfile-odf__empty";
    empty.textContent = copy.noText;
    sheet.append(empty);
  }
  return sheet;
}

export async function captureOpenDocument(
  doc: OdfDocument,
  images: ReadonlyMap<string, string>,
  copy: OpenDocumentCopy,
  options: CaptureImageOptions,
  openSignal: AbortSignal,
  disposed: () => boolean,
): Promise<Blob> {
  validateCaptureOptions(options, openSignal, disposed(), "OpenDocument viewer");
  const resolved = resolveOpenDocumentCaptureTarget(doc, options.target);

  const wrapper = document.createElement("div");
  wrapper.className = "anyfile-odf__page";
  wrapper.style.padding = `${CAPTURE_PADDING}px`;
  wrapper.style.background = "#ffffff";
  wrapper.style.color = "#111827";
  wrapper.style.fontFamily = "system-ui, sans-serif";

  let natW = DEFAULT_DOCUMENT_WIDTH;
  let natH = 1200;

  if (resolved.kind === "slide" && doc.kind === "odp") {
    const slide = doc.slides[resolved.index]!;
    wrapper.style.padding = "0";
    wrapper.append(renderSlideCard(slide, images, copy));
    const dims = parseSlideDimensions(doc.pageSize);
    natW = dims.width;
    natH = dims.height;
  } else if (doc.kind === "odt") {
    const blocks = resolved.kind === "section" ? odtCaptureSections(doc)[resolved.index]!.blocks : doc.blocks;
    wrapper.append(createDocumentCaptureBody(blocks, images, copy));
    natH = Math.max(MIN_DOCUMENT_HEIGHT, Math.min(MAX_DOCUMENT_HEIGHT, 160 + blocks.length * 28));
  }

  return await captureDomElementToPng(wrapper, {
    styleText: styles,
    natW,
    natH,
    options,
    openSignal,
    disposed,
    label: "OpenDocument",
  });
}

import {
  OdfInvalidError,
  attrByLocalName,
  childElements,
  childrenByLocalName,
  firstChildByLocalName,
  isSafeLinkUrl,
  localNameOf,
  normalizePartPath,
  type OdfKind,
  type OdfPackage,
} from "./odf-package";
import { extractMasterHeadersFooters, parseOdfStyles, type OdfStyleCatalog, type OdfTextStyle } from "./odf-styles";
import type {
  OdfBlock,
  OdfComment,
  OdfDocument,
  OdfInlineRun,
  OdfListItem,
  OdfMetadata,
  OdfNote,
  OdfSlide,
  OdfTableCell,
  OdfTableRow,
} from "./odf-types";

export type {
  OdfBlock,
  OdfComment,
  OdfDocument,
  OdfInlineRun,
  OdfListItem,
  OdfMetadata,
  OdfNote,
  OdfPresentationDocument,
  OdfSlide,
  OdfTableCell,
  OdfTableRow,
  OdfTextDocument,
} from "./odf-types";

const MAX_REPEATED_CELLS = 64;
const MAX_REPEATED_ROWS = 64;
const MAX_SPACES = 64;
const MAX_LIST_DEPTH = 12;
const MAX_BLOCKS = 50_000;
const MAX_SLIDES = 2_000;
const TITLE_PREVIEW_CHARS = 80;

interface ParseState {
  readonly pkg: OdfPackage;
  readonly styles: OdfStyleCatalog;
  readonly footnotes: OdfNote[];
  readonly endnotes: OdfNote[];
  readonly comments: OdfComment[];
  readonly imagePaths: Set<string>;
  blockCount: number;
  paragraphCount: number;
  tableCount: number;
}

function mergeStyle(base: OdfTextStyle | undefined, extra: OdfTextStyle | undefined): OdfTextStyle | undefined {
  if (!base && !extra) return undefined;
  const merged: OdfTextStyle = {
    bold: extra?.bold ?? base?.bold,
    italic: extra?.italic ?? base?.italic,
    underline: extra?.underline ?? base?.underline,
    strike: extra?.strike ?? base?.strike,
    monospace: extra?.monospace ?? base?.monospace,
    superscript: extra?.superscript ?? base?.superscript,
    subscript: extra?.subscript ?? base?.subscript,
  };
  return Object.values(merged).some(Boolean) ? merged : undefined;
}

function parseMeta(metaRoot: Element | null): OdfMetadata {
  const keywords: string[] = [];
  if (!metaRoot) return { keywords };
  const officeMeta = firstChildByLocalName(metaRoot, "meta") ?? metaRoot;
  let title: string | undefined;
  let subject: string | undefined;
  let description: string | undefined;
  let creator: string | undefined;
  let initialCreator: string | undefined;
  let created: string | undefined;
  let modified: string | undefined;
  let generator: string | undefined;
  let language: string | undefined;

  for (const child of childElements(officeMeta)) {
    const tag = localNameOf(child);
    const val = child.textContent?.trim();
    if (!val) continue;
    if (tag === "title") title = val;
    else if (tag === "subject") subject = val;
    else if (tag === "description") description = val;
    else if (tag === "creator") creator = val;
    else if (tag === "initial-creator") initialCreator = val;
    else if (tag === "creation-date") created = val;
    else if (tag === "date") modified = val;
    else if (tag === "generator") generator = val;
    else if (tag === "language") language = val;
    else if (tag === "keyword") keywords.push(val);
  }

  return {
    title,
    subject,
    description,
    creator: creator ?? initialCreator,
    initialCreator,
    created,
    modified,
    generator,
    language,
    keywords,
  };
}

function extractFrameImage(frame: Element, state: ParseState): { path: string; alt: string } | null {
  const imageEl = firstChildByLocalName(frame, "image");
  if (!imageEl) return null;
  const rawHref = attrByLocalName(imageEl, "href")?.trim();
  if (!rawHref) return null;
  const path = normalizePartPath(rawHref);
  if (!path || !state.pkg.has(path)) return null;
  state.imagePaths.add(path);
  const titleText = firstChildByLocalName(frame, "title")?.textContent?.trim();
  const descText = firstChildByLocalName(frame, "desc")?.textContent?.trim();
  const frameName = attrByLocalName(frame, "name")?.trim();
  const alt = titleText || descText || frameName || path.slice(path.lastIndexOf("/") + 1);
  return { path, alt };
}

function plainTextFromRuns(runs: readonly OdfInlineRun[]): string {
  const parts: string[] = [];
  for (const run of runs) {
    if (run.kind === "text") parts.push(run.text);
    else if (run.kind === "link") parts.push(run.text);
    else if (run.kind === "break") parts.push("\n");
    else if (run.kind === "noteRef") parts.push(`[${run.citation}]`);
    else if (run.kind === "image" && run.alt) parts.push(`[Image: ${run.alt}]`);
  }
  return parts.join("");
}

function parseAnnotation(el: Element, comments: OdfComment[]): OdfComment | null {
  let author = "Unknown";
  let date: string | undefined;
  const paragraphs: string[] = [];
  for (const child of childElements(el)) {
    const tag = localNameOf(child);
    if (tag === "creator") {
      const val = child.textContent?.trim();
      if (val) author = val;
    } else if (tag === "date") {
      const val = child.textContent?.trim();
      if (val) date = val;
    } else if (tag === "p") {
      const val = child.textContent?.replace(/\s+/g, " ").trim();
      if (val) paragraphs.push(val);
    }
  }
  const text = paragraphs.join(" ").trim();
  if (!text) return null;
  const comment: OdfComment = { index: comments.length + 1, author, date, text };
  comments.push(comment);
  return comment;
}

function collectInlineRuns(
  node: Element,
  state: ParseState,
  inheritedStyle: OdfTextStyle | undefined,
  out: OdfInlineRun[],
  targetComments: OdfComment[],
): void {
  const styleName = attrByLocalName(node, "style-name");
  const currentStyle = mergeStyle(inheritedStyle, styleName ? state.styles.textStyles.get(styleName) : undefined);

  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      const raw = child.textContent ?? "";
      if (raw) out.push({ kind: "text", text: raw, style: currentStyle });
      continue;
    }
    if (child.nodeType !== 1) continue;
    const el = child as Element;
    const tag = localNameOf(el);

    if (tag === "s") {
      const countRaw = attrByLocalName(el, "c");
      const count = countRaw && /^\d+$/.test(countRaw) ? Math.min(MAX_SPACES, Math.max(1, Number(countRaw))) : 1;
      out.push({ kind: "text", text: " ".repeat(count), style: currentStyle });
    } else if (tag === "tab") {
      out.push({ kind: "text", text: "\t", style: currentStyle });
    } else if (tag === "line-break") {
      out.push({ kind: "break" });
    } else if (tag === "span") {
      collectInlineRuns(el, state, currentStyle, out, targetComments);
    } else if (tag === "a") {
      const href = attrByLocalName(el, "href")?.trim() ?? "";
      const inner: OdfInlineRun[] = [];
      collectInlineRuns(el, state, currentStyle, inner, targetComments);
      const label = plainTextFromRuns(inner).trim();
      if (label && isSafeLinkUrl(href)) {
        out.push({ kind: "link", text: label, href, style: currentStyle });
      } else {
        out.push(...inner);
      }
    } else if (tag === "note") {
      const noteClass = attrByLocalName(el, "note-class")?.toLowerCase() === "endnote" ? "endnote" : "footnote";
      const list = noteClass === "endnote" ? state.endnotes : state.footnotes;
      const id = attrByLocalName(el, "id")?.trim() || String(list.length + 1);
      const citation = firstChildByLocalName(el, "note-citation")?.textContent?.trim() || String(list.length + 1);
      const bodyEl = firstChildByLocalName(el, "note-body");
      const text = (bodyEl?.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text) {
        list.push({ id, citation, text });
        out.push({ kind: "noteRef", noteClass, id, citation });
      }
    } else if (tag === "annotation") {
      const comment = parseAnnotation(el, targetComments);
      if (comment) out.push({ kind: "commentRef", index: comment.index });
    } else if (tag === "frame") {
      const img = extractFrameImage(el, state);
      if (img) {
        out.push({ kind: "image", path: img.path, alt: img.alt });
      } else {
        const textBox = firstChildByLocalName(el, "text-box");
        if (textBox) {
          const boxText = (textBox.textContent ?? "").replace(/\s+/g, " ").trim();
          if (boxText) out.push({ kind: "text", text: ` ${boxText} `, style: currentStyle });
        }
      }
    } else if (
      tag === "date" ||
      tag === "time" ||
      tag === "page-number" ||
      tag === "page-count" ||
      tag === "title" ||
      tag === "author-name" ||
      tag === "chapter" ||
      tag === "bookmark-ref" ||
      tag === "sequence" ||
      tag === "variable-get" ||
      tag === "user-field-get" ||
      tag === "ruby" ||
      tag === "ruby-base"
    ) {
      const text = el.textContent ?? "";
      if (text) out.push({ kind: "text", text, style: currentStyle });
    }
  }
}

function parseTable(tableEl: Element, state: ParseState, targetComments: OdfComment[]): OdfBlock | null {
  const rows: OdfTableRow[] = [];
  const name = attrByLocalName(tableEl, "name")?.trim() || undefined;

  const processRow = (rowEl: Element, header: boolean) => {
    const rawCells: Array<{ cell: OdfTableCell; empty: boolean; repeat: number }> = [];
    for (const child of childElements(rowEl)) {
      const tag = localNameOf(child);
      if (tag === "covered-table-cell") continue;
      if (tag !== "table-cell") continue;
      const repeatRaw = attrByLocalName(child, "number-columns-repeated");
      const repeat = repeatRaw && /^\d+$/.test(repeatRaw) ? Math.min(MAX_REPEATED_CELLS, Math.max(1, Number(repeatRaw))) : 1;
      const colSpanRaw = attrByLocalName(child, "number-columns-spanned");
      const colSpan = colSpanRaw && /^\d+$/.test(colSpanRaw) ? Math.max(1, Number(colSpanRaw)) : 1;
      const rowSpanRaw = attrByLocalName(child, "number-rows-spanned");
      const rowSpan = rowSpanRaw && /^\d+$/.test(rowSpanRaw) ? Math.max(1, Number(rowSpanRaw)) : 1;

      const runs: OdfInlineRun[] = [];
      const textParts: string[] = [];
      for (const cellChild of childElements(child)) {
        const cn = localNameOf(cellChild);
        if (cn === "p" || cn === "h") {
          if (runs.length > 0) runs.push({ kind: "break" });
          const pRuns: OdfInlineRun[] = [];
          collectInlineRuns(cellChild, state, undefined, pRuns, targetComments);
          runs.push(...pRuns);
          const pt = plainTextFromRuns(pRuns).replace(/\s+/g, " ").trim();
          if (pt) textParts.push(pt);
        } else if (cn === "list") {
          const lt = (cellChild.textContent ?? "").replace(/\s+/g, " ").trim();
          if (lt) {
            if (runs.length > 0) runs.push({ kind: "break" });
            runs.push({ kind: "text", text: lt });
            textParts.push(lt);
          }
        }
      }
      const text = textParts.join(" ").trim();
      rawCells.push({
        cell: { text, runs, colSpan, rowSpan },
        empty: text.length === 0 && runs.length === 0,
        repeat,
      });
    }

    // Drop trailing empty repeated cells (common in LibreOffice tables).
    while (rawCells.length > 0 && rawCells[rawCells.length - 1]!.empty) {
      rawCells.pop();
    }
    if (rawCells.length === 0) return;

    const cells: OdfTableCell[] = [];
    for (const item of rawCells) {
      for (let i = 0; i < item.repeat; i += 1) cells.push(item.cell);
    }

    const rowRepeatRaw = attrByLocalName(rowEl, "number-rows-repeated");
    const rowRepeat =
      rowRepeatRaw && /^\d+$/.test(rowRepeatRaw) ? Math.min(MAX_REPEATED_ROWS, Math.max(1, Number(rowRepeatRaw))) : 1;
    for (let i = 0; i < rowRepeat; i += 1) rows.push({ header, cells });
  };

  for (const child of childElements(tableEl)) {
    const tag = localNameOf(child);
    if (tag === "table-header-rows") {
      for (const row of childrenByLocalName(child, "table-row")) processRow(row, true);
    } else if (tag === "table-row") {
      processRow(child, false);
    } else if (tag === "table-row-group") {
      for (const row of childrenByLocalName(child, "table-row")) processRow(row, false);
    }
  }

  if (rows.length === 0) return null;
  state.tableCount += 1;
  return { kind: "table", name, rows };
}

function parseList(
  listEl: Element,
  state: ParseState,
  targetComments: OdfComment[],
  depth: number,
  inheritedListStyle?: string,
): OdfBlock | null {
  if (depth > MAX_LIST_DEPTH) return null;
  const styleName = attrByLocalName(listEl, "style-name") ?? inheritedListStyle;
  const ordered = styleName ? (state.styles.listOrdered.get(styleName)?.get(depth) ?? false) : false;
  const items: OdfListItem[] = [];

  for (const itemEl of childrenByLocalName(listEl, "list-item")) {
    const blocks: OdfBlock[] = [];
    walkBlocks(itemEl, state, blocks, targetComments, depth, styleName);
    if (blocks.length > 0) items.push({ blocks });
  }
  return items.length > 0 ? { kind: "list", ordered, items } : null;
}

function walkBlocks(
  container: Element,
  state: ParseState,
  out: OdfBlock[],
  targetComments: OdfComment[],
  listDepth = 0,
  inheritedListStyle?: string,
): void {
  for (const child of childElements(container)) {
    if (state.blockCount >= MAX_BLOCKS) return;
    const tag = localNameOf(child);

    if (tag === "tracked-changes" || tag === "sequence-decls" || tag === "variable-decls" || tag === "user-field-decls") {
      continue;
    }

    if (tag === "h" || tag === "p") {
      const runs: OdfInlineRun[] = [];
      collectInlineRuns(child, state, undefined, runs, targetComments);
      const plainText = plainTextFromRuns(runs).trim();
      const hasImage = runs.some((r) => r.kind === "image");
      if (!plainText && !hasImage) continue;

      state.blockCount += 1;
      state.paragraphCount += 1;
      if (tag === "h") {
        const lvlRaw = attrByLocalName(child, "outline-level");
        const level = lvlRaw && /^\d+$/.test(lvlRaw) ? Math.min(6, Math.max(1, Number(lvlRaw))) : 1;
        out.push({ kind: "heading", level, runs, plainText });
      } else {
        out.push({ kind: "paragraph", runs, plainText });
      }
    } else if (tag === "list") {
      const list = parseList(child, state, targetComments, listDepth + 1, inheritedListStyle);
      if (list) {
        state.blockCount += 1;
        out.push(list);
      }
    } else if (tag === "table") {
      const table = parseTable(child, state, targetComments);
      if (table) {
        state.blockCount += 1;
        out.push(table);
      }
    } else if (tag === "section" || tag === "index-body" || tag === "table-of-content") {
      walkBlocks(child, state, out, targetComments, listDepth, inheritedListStyle);
    } else if (tag === "frame") {
      const img = extractFrameImage(child, state);
      if (img) {
        state.blockCount += 1;
        out.push({ kind: "image", path: img.path, alt: img.alt });
      }
      const textBox = firstChildByLocalName(child, "text-box");
      if (textBox) walkBlocks(textBox, state, out, targetComments, listDepth, inheritedListStyle);
      const tbl = firstChildByLocalName(child, "table");
      if (tbl) {
        const table = parseTable(tbl, state, targetComments);
        if (table) {
          state.blockCount += 1;
          out.push(table);
        }
      }
    } else if (tag === "g") {
      walkBlocks(child, state, out, targetComments, listDepth, inheritedListStyle);
    } else if (tag === "annotation") {
      parseAnnotation(child, targetComments);
    }
  }
}

function parseSlidePage(pageEl: Element, index: number, state: ParseState): OdfSlide {
  const name = attrByLocalName(pageEl, "name")?.trim() || undefined;
  const pageStyle = attrByLocalName(pageEl, "style-name");
  const hidden = pageStyle ? state.styles.hiddenPageStyles.has(pageStyle) : false;

  const blocks: OdfBlock[] = [];
  const notes: string[] = [];
  const comments: OdfComment[] = [];
  const startTables = state.tableCount;
  let titleText = "";

  const walkShapes = (container: Element) => {
    for (const child of childElements(container)) {
      const tag = localNameOf(child);
      if (tag === "notes") {
        for (const frame of childrenByLocalName(child, "frame")) {
          const pClass = attrByLocalName(frame, "class")?.toLowerCase();
          if (pClass === "page" || pClass === "header" || pClass === "footer" || pClass === "date-time" || pClass === "page-number") {
            continue;
          }
          const textBox = firstChildByLocalName(frame, "text-box");
          if (!textBox) continue;
          for (const p of childrenByLocalName(textBox, "p")) {
            const line = (p.textContent ?? "").replace(/\s+/g, " ").trim();
            if (line) notes.push(line);
          }
        }
      } else if (tag === "annotation") {
        parseAnnotation(child, comments);
      } else if (tag === "frame") {
        const pClass = attrByLocalName(child, "class")?.toLowerCase();
        if (pClass === "page-number" || pClass === "date-time" || pClass === "footer" || pClass === "header") continue;
        const img = extractFrameImage(child, state);
        if (img) {
          state.blockCount += 1;
          blocks.push({ kind: "image", path: img.path, alt: img.alt });
        }
        const textBox = firstChildByLocalName(child, "text-box");
        if (textBox) {
          const frameBlocks: OdfBlock[] = [];
          walkBlocks(textBox, state, frameBlocks, comments);
          if ((pClass === "title" || pClass === "subtitle") && !titleText && frameBlocks.length > 0) {
            const first = frameBlocks[0]!;
            if (first.kind === "paragraph" || first.kind === "heading") {
              if (pClass === "title") {
                titleText = first.plainText.replace(/\s+/g, " ").trim();
                blocks.push(...frameBlocks.slice(1));
                continue;
              }
            }
          }
          blocks.push(...frameBlocks);
        }
        const tbl = firstChildByLocalName(child, "table");
        if (tbl) {
          const table = parseTable(tbl, state, comments);
          if (table) {
            state.blockCount += 1;
            blocks.push(table);
          }
        }
      } else if (tag === "g") {
        walkShapes(child);
      } else if (tag === "custom-shape" || tag === "rect" || tag === "ellipse" || tag === "polygon" || tag === "caption") {
        walkBlocks(child, state, blocks, comments);
      }
    }
  };

  walkShapes(pageEl);

  if (!titleText) {
    for (const block of blocks) {
      if (block.kind === "heading" || block.kind === "paragraph") {
        titleText = block.plainText.split("\n")[0]?.trim() ?? "";
        if (titleText) break;
      }
    }
  }

  return {
    index,
    name,
    title: titleText.slice(0, TITLE_PREVIEW_CHARS),
    hidden,
    blocks,
    notes,
    comments,
    tableCount: state.tableCount - startTables,
  };
}

export async function parseOdfDocument(pkg: OdfPackage): Promise<OdfDocument> {
  const [contentRoot, stylesRoot, metaRoot] = await Promise.all([
    pkg.readXml("content.xml"),
    pkg.readOptionalXml("styles.xml"),
    pkg.readOptionalXml("meta.xml"),
  ]);

  const body = firstChildByLocalName(contentRoot, "body");
  if (!body) throw new OdfInvalidError("OpenDocument content.xml is missing office:body.");

  const textBody = firstChildByLocalName(body, "text");
  const presentationBody = firstChildByLocalName(body, "presentation");

  let kind: OdfKind;
  if (textBody && !presentationBody) kind = "odt";
  else if (presentationBody && !textBody) kind = "odp";
  else if (pkg.kindHint) kind = pkg.kindHint;
  else throw new OdfInvalidError("Unsupported OpenDocument body type (expected text or presentation).");

  const styles = parseOdfStyles(stylesRoot, contentRoot);
  const meta = parseMeta(metaRoot);
  const thumbnailPath = pkg.has("Thumbnails/thumbnail.png") ? "Thumbnails/thumbnail.png" : undefined;

  const state: ParseState = {
    pkg,
    styles,
    footnotes: [],
    endnotes: [],
    comments: [],
    imagePaths: new Set<string>(),
    blockCount: 0,
    paragraphCount: 0,
    tableCount: 0,
  };

  if (kind === "odt") {
    if (!textBody) throw new OdfInvalidError("OpenDocument text file is missing office:text.");
    const blocks: OdfBlock[] = [];
    walkBlocks(textBody, state, blocks, state.comments);
    return {
      kind: "odt",
      meta,
      pageSize: styles.pageSize,
      blocks,
      footnotes: state.footnotes,
      endnotes: state.endnotes,
      comments: state.comments,
      headersFooters: extractMasterHeadersFooters(stylesRoot),
      thumbnailPath,
      imagePaths: Array.from(state.imagePaths),
      embeddedFiles: pkg.embeddedFiles(),
      paragraphCount: state.paragraphCount,
      tableCount: state.tableCount,
    };
  }

  if (!presentationBody) throw new OdfInvalidError("OpenDocument presentation file is missing office:presentation.");
  const pages = childrenByLocalName(presentationBody, "page").slice(0, MAX_SLIDES);
  const slides = pages.map((page, index) => parseSlidePage(page, index, state));

  return {
    kind: "odp",
    meta,
    pageSize: styles.pageSize,
    slides,
    thumbnailPath,
    imagePaths: Array.from(state.imagePaths),
    embeddedFiles: pkg.embeddedFiles(),
  };
}

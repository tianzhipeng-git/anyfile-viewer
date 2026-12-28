import { createInspectorShell, createNotice, createSection, el, viewerTheme as t, type InspectorShell } from "@anyfile/viewer-ui";

import type {
  OdfBlock,
  OdfComment,
  OdfDocument,
  OdfInlineRun,
  OdfNote,
  OdfPresentationDocument,
  OdfSlide,
  OdfTableRow,
  OdfTextDocument,
} from "./odf-model";

export interface OpenDocumentCopy {
  readonly odtSubtitle: string;
  readonly odpSubtitle: string;
  readonly slides: (count: number) => string;
  readonly paragraphs: (count: number) => string;
  readonly tables: (count: number) => string;
  readonly images: (count: number) => string;
  readonly author: string;
  readonly subject: string;
  readonly modified: string;
  readonly generator: string;
  readonly outline: string;
  readonly slide: (index: number) => string;
  readonly hiddenSlide: string;
  readonly speakerNotes: string;
  readonly comments: string;
  readonly footnotes: string;
  readonly endnotes: string;
  readonly headersFooters: string;
  readonly savedPreview: string;
  readonly emptySlide: string;
  readonly noText: string;
  readonly limitation: string;
}

export const styles = `
  .anyfile-odf__page { max-width: 900px; margin: 0 auto; padding: 16px; display: grid; gap: 16px; }
  .anyfile-odf__meta { display: flex; flex-wrap: wrap; gap: 8px 18px; padding: 10px 14px; border: 1px solid ${t.border}; border-radius: 8px; background: ${t.surface}; font-size: 13px; color: ${t.muted}; }
  .anyfile-odf__meta strong { color: ${t.foreground}; font-weight: 600; margin-right: 4px; }
  .anyfile-odf__toc { display: flex; flex-wrap: wrap; gap: 6px; }
  .anyfile-odf__toc-btn { appearance: none; border: 1px solid ${t.border}; background: ${t.surface}; color: ${t.foreground}; border-radius: 6px; padding: 4px 10px; font-size: 12px; cursor: pointer; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .anyfile-odf__toc-btn:hover { border-color: ${t.accent}; color: ${t.accent}; }
  .anyfile-odf__sheet { padding: 24px 28px; border: 1px solid ${t.border}; border-radius: 8px; background: ${t.surface}; line-height: 1.65; font-size: 14px; }
  .anyfile-odf__sheet h1, .anyfile-odf__sheet h2, .anyfile-odf__sheet h3, .anyfile-odf__sheet h4, .anyfile-odf__sheet h5, .anyfile-odf__sheet h6 { margin: 1.25em 0 0.5em; line-height: 1.3; font-weight: 600; }
  .anyfile-odf__sheet h1:first-child, .anyfile-odf__sheet h2:first-child, .anyfile-odf__sheet p:first-child { margin-top: 0; }
  .anyfile-odf__sheet h1 { font-size: 1.6em; }
  .anyfile-odf__sheet h2 { font-size: 1.35em; }
  .anyfile-odf__sheet h3 { font-size: 1.15em; }
  .anyfile-odf__sheet p, .anyfile-odf__slide-body p { margin: 0 0 0.75em; white-space: pre-wrap; overflow-wrap: anywhere; }
  .anyfile-odf__sheet ul, .anyfile-odf__sheet ol, .anyfile-odf__slide-body ul, .anyfile-odf__slide-body ol { margin: 0 0 0.75em; padding-left: 1.5em; }
  .anyfile-odf__sheet li, .anyfile-odf__slide-body li { margin-bottom: 0.3em; }
  .anyfile-odf__sheet a, .anyfile-odf__slide-body a { color: ${t.accent}; text-decoration: underline; }
  .anyfile-odf__code { font-family: ${t.fontMono}; font-size: 0.92em; padding: 1px 4px; border-radius: 4px; background: color-mix(in srgb, ${t.foreground} 8%, transparent); }
  .anyfile-odf__ref { font-size: 0.78em; color: ${t.accent}; margin-left: 2px; }
  .anyfile-odf__table-wrap { overflow-x: auto; margin: 0.9em 0; }
  .anyfile-odf__table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .anyfile-odf__table th, .anyfile-odf__table td { border: 1px solid ${t.border}; padding: 6px 10px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  .anyfile-odf__table th { background: color-mix(in srgb, ${t.foreground} 6%, ${t.surface}); font-weight: 600; }
  .anyfile-odf__figure { margin: 1em 0; text-align: center; }
  .anyfile-odf__figure img { max-width: 100%; max-height: 520px; height: auto; border: 1px solid ${t.border}; border-radius: 4px; background: #fff; }
  .anyfile-odf__figure figcaption { margin-top: 6px; font-size: 12px; color: ${t.muted}; }
  .anyfile-odf__inline-img { max-width: 100%; max-height: 360px; height: auto; vertical-align: middle; border: 1px solid ${t.border}; border-radius: 4px; background: #fff; }
  .anyfile-odf__img-placeholder { display: inline-block; padding: 4px 8px; border: 1px dashed ${t.border}; border-radius: 4px; font-size: 12px; color: ${t.muted}; }
  .anyfile-odf__slide { border: 1px solid ${t.border}; border-radius: 8px; background: ${t.surface}; overflow: hidden; }
  .anyfile-odf__slide-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 14px; border-bottom: 1px solid ${t.border}; background: color-mix(in srgb, ${t.foreground} 4%, ${t.surface}); font-size: 13px; }
  .anyfile-odf__slide-head strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .anyfile-odf__slide-badge { font-size: 11px; padding: 2px 6px; border-radius: 4px; border: 1px solid ${t.border}; color: ${t.muted}; flex: none; }
  .anyfile-odf__slide-body { padding: 16px 20px; font-size: 14px; line-height: 1.6; }
  .anyfile-odf__notes { padding: 12px 20px; border-top: 1px dashed ${t.border}; background: color-mix(in srgb, ${t.foreground} 2%, ${t.surface}); font-size: 13px; color: ${t.muted}; }
  .anyfile-odf__notes h4 { margin: 0 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; }
  .anyfile-odf__notes p { margin: 0 0 4px; }
  .anyfile-odf__preview { display: block; max-width: 100%; max-height: 420px; margin: 0 auto; border: 1px solid ${t.border}; border-radius: 4px; background: #fff; }
  .anyfile-odf__list-section { margin: 0; padding-left: 1.25em; font-size: 13px; display: grid; gap: 6px; }
  .anyfile-odf__empty { color: ${t.muted}; font-style: italic; margin: 0; }
  @container (max-width: 600px) { .anyfile-odf__sheet { padding: 16px; } .anyfile-odf__slide-body { padding: 12px 14px; } }
`;

function renderStyledText(text: string, style: OdfInlineRun & { kind: "text" | "link" }): Node {
  let node: Node = document.createTextNode(text);
  const s = style.style;
  if (!s) return node;
  if (s.monospace) {
    const code = el("code", "anyfile-odf__code");
    code.append(node);
    node = code;
  }
  if (s.bold) {
    const strong = el("strong");
    strong.append(node);
    node = strong;
  }
  if (s.italic) {
    const em = el("em");
    em.append(node);
    node = em;
  }
  if (s.underline) {
    const u = el("u");
    u.append(node);
    node = u;
  }
  if (s.strike) {
    const del = el("del");
    del.append(node);
    node = del;
  }
  if (s.superscript) {
    const sup = el("sup");
    sup.append(node);
    node = sup;
  } else if (s.subscript) {
    const sub = el("sub");
    sub.append(node);
    node = sub;
  }
  return node;
}

function appendRuns(parent: HTMLElement, runs: readonly OdfInlineRun[], images: ReadonlyMap<string, string>): void {
  for (const run of runs) {
    if (run.kind === "text") {
      parent.append(renderStyledText(run.text, run));
    } else if (run.kind === "link") {
      const a = el("a", { attrs: { href: run.href, target: "_blank", rel: "noreferrer noopener" } });
      a.append(renderStyledText(run.text, run));
      parent.append(a);
    } else if (run.kind === "break") {
      parent.append(el("br"));
    } else if (run.kind === "noteRef") {
      parent.append(el("sup", "anyfile-odf__ref", `[${run.citation}]`));
    } else if (run.kind === "commentRef") {
      parent.append(el("sup", "anyfile-odf__ref", `[#${run.index}]`));
    } else if (run.kind === "image") {
      const url = images.get(run.path);
      if (url) {
        parent.append(el("img", { className: "anyfile-odf__inline-img", attrs: { src: url, alt: run.alt, loading: "lazy", decoding: "async" } }));
      } else {
        parent.append(el("span", "anyfile-odf__img-placeholder", `[${run.alt}]`));
      }
    }
  }
}

function renderTable(rows: readonly OdfTableRow[], images: ReadonlyMap<string, string>): HTMLElement {
  const table = el("table", "anyfile-odf__table");
  const hasExplicitHeader = rows.some((r) => r.header);
  const thead = el("thead");
  const tbody = el("tbody");

  rows.forEach((row, rowIndex) => {
    const isHeader = hasExplicitHeader ? row.header : rowIndex === 0 && rows.length > 1;
    const tr = el("tr");
    for (const cell of row.cells) {
      const cellEl = el(isHeader ? "th" : "td");
      if (cell.colSpan > 1) cellEl.setAttribute("colspan", String(cell.colSpan));
      if (cell.rowSpan > 1) cellEl.setAttribute("rowspan", String(cell.rowSpan));
      if (cell.runs.length > 0) appendRuns(cellEl, cell.runs, images);
      else cellEl.textContent = cell.text;
      tr.append(cellEl);
    }
    if (isHeader) thead.append(tr);
    else tbody.append(tr);
  });

  if (thead.childElementCount > 0) table.append(thead);
  if (tbody.childElementCount > 0) table.append(tbody);
  return el("div", "anyfile-odf__table-wrap", table);
}

export function renderBlock(
  block: OdfBlock,
  images: ReadonlyMap<string, string>,
  headingAnchors?: Array<{ readonly id: string; readonly title: string; readonly element: HTMLElement }>,
): HTMLElement {
  if (block.kind === "heading") {
    const tag = `h${Math.min(6, Math.max(1, block.level))}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
    const h = el(tag);
    appendRuns(h, block.runs, images);
    if (headingAnchors && block.plainText) {
      const id = `odf-heading-${headingAnchors.length + 1}`;
      headingAnchors.push({ id, title: block.plainText, element: h });
    }
    return h;
  }
  if (block.kind === "paragraph") {
    const p = el("p");
    appendRuns(p, block.runs, images);
    return p;
  }
  if (block.kind === "list") {
    const listEl = el(block.ordered ? "ol" : "ul");
    for (const item of block.items) {
      const li = el("li");
      for (const child of item.blocks) li.append(renderBlock(child, images));
      listEl.append(li);
    }
    return listEl;
  }
  if (block.kind === "table") return renderTable(block.rows, images);

  const figure = el("figure", "anyfile-odf__figure");
  const url = images.get(block.path);
  if (url) {
    figure.append(el("img", { attrs: { src: url, alt: block.alt, loading: "lazy", decoding: "async" } }));
    if (block.alt) figure.append(el("figcaption", undefined, block.alt));
  } else {
    figure.append(el("span", "anyfile-odf__img-placeholder", `[${block.alt}]`));
  }
  return figure;
}

function renderMetadataBar(doc: OdfDocument, copy: OpenDocumentCopy): HTMLElement | null {
  const entries: Array<[string, string]> = [];
  if (doc.meta.creator) entries.push([copy.author, doc.meta.creator]);
  if (doc.meta.subject) entries.push([copy.subject, doc.meta.subject]);
  if (doc.meta.modified) entries.push([copy.modified, doc.meta.modified]);
  if (doc.meta.generator) entries.push([copy.generator, doc.meta.generator]);
  if (entries.length === 0) return null;

  const bar = el("div", "anyfile-odf__meta");
  for (const [label, value] of entries) {
    bar.append(el("span", undefined, el("strong", undefined, `${label}:`), value));
  }
  return bar;
}

function renderNotesSection(title: string, notes: readonly OdfNote[]): HTMLElement {
  const list = el("ul", "anyfile-odf__list-section");
  for (const note of notes) {
    list.append(el("li", undefined, el("strong", undefined, `[${note.citation}] `), note.text));
  }
  return createSection(title, list);
}

function renderCommentsSection(title: string, comments: readonly OdfComment[]): HTMLElement {
  const list = el("ul", "anyfile-odf__list-section");
  for (const comment of comments) {
    const meta = comment.date ? `${comment.author}, ${comment.date}` : comment.author;
    list.append(el("li", undefined, el("strong", undefined, `#${comment.index} (${meta}): `), comment.text));
  }
  return createSection(title, list);
}

function renderOdtPage(
  page: HTMLElement,
  doc: OdfTextDocument,
  images: ReadonlyMap<string, string>,
  copy: OpenDocumentCopy,
): void {
  const sheet = el("article", "anyfile-odf__sheet");
  const anchors: Array<{ readonly id: string; readonly title: string; readonly element: HTMLElement }> = [];
  for (const block of doc.blocks) {
    sheet.append(renderBlock(block, images, anchors));
  }
  if (doc.blocks.length === 0) {
    sheet.append(el("p", "anyfile-odf__empty", copy.noText));
  }

  if (anchors.length > 1) {
    const toc = el("nav", "anyfile-odf__toc");
    toc.setAttribute("aria-label", copy.outline);
    for (const anchor of anchors.slice(0, 40)) {
      const btn = el("button", { className: "anyfile-odf__toc-btn", attrs: { type: "button", title: anchor.title } }, anchor.title);
      btn.addEventListener("click", () => anchor.element.scrollIntoView({ behavior: "smooth", block: "start" }));
      toc.append(btn);
    }
    page.append(createSection(copy.outline, toc));
  }

  page.append(sheet);
  if (doc.footnotes.length > 0) page.append(renderNotesSection(copy.footnotes, doc.footnotes));
  if (doc.endnotes.length > 0) page.append(renderNotesSection(copy.endnotes, doc.endnotes));
  if (doc.comments.length > 0) page.append(renderCommentsSection(copy.comments, doc.comments));
  if (doc.headersFooters.length > 0) {
    const list = el("ul", "anyfile-odf__list-section");
    for (const item of doc.headersFooters) list.append(el("li", undefined, item));
    page.append(createSection(copy.headersFooters, list));
  }
}

export function renderSlideCard(
  slide: OdfSlide,
  images: ReadonlyMap<string, string>,
  copy: OpenDocumentCopy,
): HTMLElement {
  const label = copy.slide(slide.index + 1);
  const headingText = slide.title ? `${label} — ${slide.title}` : label;
  const head = el("header", "anyfile-odf__slide-head", el("strong", { attrs: { title: headingText } }, headingText));
  if (slide.hidden) head.append(el("span", "anyfile-odf__slide-badge", copy.hiddenSlide));

  const body = el("div", "anyfile-odf__slide-body");
  if (slide.blocks.length > 0) {
    for (const block of slide.blocks) body.append(renderBlock(block, images));
  } else if (!slide.title) {
    body.append(el("p", "anyfile-odf__empty", copy.emptySlide));
  }

  const card = el("article", "anyfile-odf__slide", head, body);
  card.setAttribute("aria-label", label);

  if (slide.notes.length > 0) {
    const notesBox = el("div", "anyfile-odf__notes", el("h4", undefined, copy.speakerNotes));
    for (const line of slide.notes) notesBox.append(el("p", undefined, line));
    card.append(notesBox);
  }
  if (slide.comments.length > 0) {
    const commentsBox = el("div", "anyfile-odf__notes", el("h4", undefined, copy.comments));
    for (const cm of slide.comments) {
      const meta = cm.date ? `${cm.author}, ${cm.date}` : cm.author;
      commentsBox.append(el("p", undefined, el("strong", undefined, `${meta}: `), cm.text));
    }
    card.append(commentsBox);
  }

  return card;
}

function renderOdpPage(
  page: HTMLElement,
  doc: OdfPresentationDocument,
  thumbnailUrl: string | undefined,
  images: ReadonlyMap<string, string>,
  copy: OpenDocumentCopy,
): void {
  if (thumbnailUrl && doc.imagePaths.length === 0) {
    page.append(
      createSection(
        copy.savedPreview,
        el("img", { className: "anyfile-odf__preview", attrs: { src: thumbnailUrl, alt: copy.savedPreview } }),
      ),
    );
  }
  if (doc.slides.length === 0) {
    page.append(el("p", "anyfile-odf__empty", copy.noText));
    return;
  }
  for (const slide of doc.slides) {
    page.append(renderSlideCard(slide, images, copy));
  }
}

export function renderOpenDocument(
  fileName: string,
  doc: OdfDocument,
  thumbnailUrl: string | undefined,
  images: ReadonlyMap<string, string>,
  copy: OpenDocumentCopy,
): InspectorShell {
  const isOdp = doc.kind === "odp";
  const stats: string[] = isOdp
    ? [copy.slides(doc.slides.length), ...(doc.pageSize ? [doc.pageSize] : [])]
    : [
        copy.paragraphs(doc.paragraphCount),
        ...(doc.tableCount > 0 ? [copy.tables(doc.tableCount)] : []),
        ...(doc.imagePaths.length > 0 ? [copy.images(doc.imagePaths.length)] : []),
      ];

  const shell = createInspectorShell({
    className: "anyfile-odf",
    title: doc.meta.title || fileName,
    subtitle: isOdp ? copy.odpSubtitle : copy.odtSubtitle,
    badges: [{ text: isOdp ? "ODP" : "ODT", tone: "neutral" }],
    stats,
    extraStyles: styles,
  });

  const page = el("div", "anyfile-odf__page", createNotice(copy.limitation));
  const metaBar = renderMetadataBar(doc, copy);
  if (metaBar) page.append(metaBar);

  if (doc.kind === "odt") {
    renderOdtPage(page, doc, images, copy);
  } else {
    renderOdpPage(page, doc, thumbnailUrl, images, copy);
  }

  shell.viewport.append(page);
  return shell;
}

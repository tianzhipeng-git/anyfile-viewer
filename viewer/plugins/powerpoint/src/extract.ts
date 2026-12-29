import {
  abortError,
  createSessionExtractor,
  markdownDocumentHeader,
  readPagedTextDocument,
  type ExtractContext,
  type ExtractorSession,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
} from "@anyfile/viewer-protocol";
import {
  attrByLocalName,
  childElements,
  childrenByLocalName,
  descendantsByLocalName,
  embeddedEntryTargets,
  firstChildByLocalName,
  formatMarkdownTable,
  isSafeLinkUrl,
  localNameOf,
  mapOoxmlError,
  openOoxmlPackage,
  readEmbeddedEntry,
  relIdOf,
  type OoxmlEmbeddedFile,
  type OoxmlPackage,
  type OoxmlProperties,
} from "@anyfile/word-viewer/ooxml";

const PLUGIN_ID = "powerpoint-presentation";
const EMU_PER_INCH = 914400;
const TITLE_PREVIEW_CHARS = 80;
const IGNORED_NOTE_PLACEHOLDERS = new Set(["sldnum", "hdr", "ftr", "dt", "sldimg"]);

interface SlideComment {
  readonly author: string;
  readonly date?: string;
  readonly text: string;
}

interface SlideSummary {
  readonly index: number;
  readonly path: string;
  readonly title: string;
  readonly hidden: boolean;
  readonly blocks: readonly string[];
  readonly notes: readonly string[];
  readonly comments: readonly SlideComment[];
  readonly tableCount: number;
}

interface PresentationModel {
  readonly properties: OoxmlProperties;
  readonly slideSize: string | null;
  readonly slides: readonly SlideSummary[];
  readonly embeddedFiles: readonly OoxmlEmbeddedFile[];
}

function formatSlideSize(presentationRoot: Element): string | null {
  const sldSz = firstChildByLocalName(presentationRoot, "sldSz");
  if (!sldSz) return null;
  const cx = Number(attrByLocalName(sldSz, "cx"));
  const cy = Number(attrByLocalName(sldSz, "cy"));
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || cx <= 0 || cy <= 0) return null;
  const w = Number((cx / EMU_PER_INCH).toFixed(2));
  const h = Number((cy / EMU_PER_INCH).toFixed(2));
  return `${w} × ${h} in`;
}

function extractDrawingParagraph(p: Element, links: ReadonlyMap<string, string>): string {
  const parts: string[] = [];
  for (const child of childElements(p)) {
    const name = localNameOf(child);
    if (name === "r" || name === "fld") {
      const rPr = firstChildByLocalName(child, "rPr");
      const hlink = rPr ? firstChildByLocalName(rPr, "hlinkClick") : undefined;
      const relId = hlink ? relIdOf(hlink) : null;
      const url = relId ? links.get(relId) : undefined;
      const text = firstChildByLocalName(child, "t")?.textContent ?? "";
      if (!text) continue;
      if (url && isSafeLinkUrl(url)) parts.push(`[${text}](${url})`);
      else parts.push(text);
    } else if (name === "br") {
      parts.push("\n");
    }
  }
  const text = parts.join("").trim();
  if (!text) return "";

  const pPr = firstChildByLocalName(p, "pPr");
  if (!pPr) return text;
  const hasExplicitNoBullet = firstChildByLocalName(pPr, "buNone") !== undefined;
  const hasBullet =
    !hasExplicitNoBullet &&
    (firstChildByLocalName(pPr, "buChar") !== undefined ||
      firstChildByLocalName(pPr, "buAutoNum") !== undefined ||
      firstChildByLocalName(pPr, "buBlip") !== undefined);
  const lvlRaw = attrByLocalName(pPr, "lvl");
  const lvl = lvlRaw !== null && /^\d+$/.test(lvlRaw) ? Math.min(6, Number(lvlRaw)) : 0;
  if (hasBullet || lvl > 0) {
    const ordered = firstChildByLocalName(pPr, "buAutoNum") !== undefined;
    return `${"  ".repeat(lvl)}${ordered ? "1. " : "- "}${text}`;
  }
  return text;
}

function extractTextBody(txBody: Element, links: ReadonlyMap<string, string>): string[] {
  const lines: string[] = [];
  for (const p of childrenByLocalName(txBody, "p")) {
    const line = extractDrawingParagraph(p, links);
    if (line) lines.push(line);
  }
  return lines;
}

function placeholderTypeOf(shape: Element): string | null {
  const nvSpPr = firstChildByLocalName(shape, "nvSpPr");
  const nvPr = nvSpPr ? firstChildByLocalName(nvSpPr, "nvPr") : undefined;
  const ph = nvPr ? firstChildByLocalName(nvPr, "ph") : undefined;
  return ph ? (attrByLocalName(ph, "type")?.toLowerCase() ?? "body") : null;
}

function extractTable(tbl: Element, links: ReadonlyMap<string, string>): string {
  const rows: string[][] = [];
  for (const tr of childrenByLocalName(tbl, "tr")) {
    const cells: string[] = [];
    for (const tc of childrenByLocalName(tr, "tc")) {
      const txBody = firstChildByLocalName(tc, "txBody");
      const text = txBody ? extractTextBody(txBody, links).join(" ").replace(/\s+/g, " ").trim() : "";
      cells.push(text);
    }
    if (cells.length > 0) rows.push(cells);
  }
  return formatMarkdownTable(rows);
}

function walkShapeTree(
  container: Element,
  links: ReadonlyMap<string, string>,
  state: { title?: string; blocks: string[]; tableCount: number },
): void {
  for (const child of childElements(container)) {
    const name = localNameOf(child);
    if (name === "sp") {
      const txBody = firstChildByLocalName(child, "txBody");
      if (!txBody) continue;
      const lines = extractTextBody(txBody, links);
      if (lines.length === 0) continue;
      const phType = placeholderTypeOf(child);
      if ((phType === "title" || phType === "ctrtitle") && !state.title) {
        state.title = lines.join(" ").replace(/\s+/g, " ").trim();
        continue;
      }
      if (phType === "sldnum") continue;
      state.blocks.push(lines.join("\n"));
    } else if (name === "graphicFrame") {
      for (const tbl of descendantsByLocalName(child, "tbl")) {
        const md = extractTable(tbl, links);
        if (md) {
          state.blocks.push(md);
          state.tableCount += 1;
        }
      }
    } else if (name === "grpSp") {
      walkShapeTree(child, links, state);
    } else if (name === "pic") {
      const nvPicPr = firstChildByLocalName(child, "nvPicPr");
      const cNvPr = nvPicPr ? firstChildByLocalName(nvPicPr, "cNvPr") : undefined;
      const descr = cNvPr ? attrByLocalName(cNvPr, "descr")?.trim() : "";
      if (descr) state.blocks.push(`[Image: ${descr}]`);
    }
  }
}

async function parseCommentAuthors(pkg: OoxmlPackage, presRels: readonly { type: string; target: string; external: boolean }[]): Promise<ReadonlyMap<string, string>> {
  const target =
    presRels.find((rel) => !rel.external && rel.type.endsWith("/commentAuthors"))?.target ?? "ppt/commentAuthors.xml";
  const root = await pkg.readOptionalXml(target);
  const authors = new Map<string, string>();
  if (!root) return authors;
  for (const el of childrenByLocalName(root, "cmAuthor")) {
    const id = attrByLocalName(el, "id");
    const name = attrByLocalName(el, "name")?.trim();
    if (id && name) authors.set(id, name);
  }
  return authors;
}

async function parseSlideNotes(pkg: OoxmlPackage, notesPath: string): Promise<string[]> {
  const root = await pkg.readOptionalXml(notesPath);
  if (!root) return [];
  const cSld = firstChildByLocalName(root, "cSld");
  const spTree = cSld ? firstChildByLocalName(cSld, "spTree") : undefined;
  if (!spTree) return [];
  const emptyLinks = new Map<string, string>();
  const lines: string[] = [];
  for (const sp of descendantsByLocalName(spTree, "sp")) {
    const phType = placeholderTypeOf(sp);
    if (phType && IGNORED_NOTE_PLACEHOLDERS.has(phType)) continue;
    const txBody = firstChildByLocalName(sp, "txBody");
    if (!txBody) continue;
    lines.push(...extractTextBody(txBody, emptyLinks));
  }
  return lines;
}

async function parseSlideComments(
  pkg: OoxmlPackage,
  commentsPath: string,
  authors: ReadonlyMap<string, string>,
): Promise<SlideComment[]> {
  const root = await pkg.readOptionalXml(commentsPath);
  if (!root) return [];
  const comments: SlideComment[] = [];
  for (const cm of childrenByLocalName(root, "cm")) {
    const authorId = attrByLocalName(cm, "authorId") ?? "";
    const author = authors.get(authorId) ?? (authorId ? `Author #${authorId}` : "Unknown");
    const date = attrByLocalName(cm, "dt")?.trim() || undefined;
    const text = firstChildByLocalName(cm, "text")?.textContent?.trim() ?? "";
    if (text) comments.push({ author, date, text });
  }
  return comments;
}

async function parseSlide(
  pkg: OoxmlPackage,
  slidePath: string,
  index: number,
  authors: ReadonlyMap<string, string>,
): Promise<SlideSummary> {
  const root = await pkg.readXml(slidePath);
  const hidden = attrByLocalName(root, "show") === "0";
  const rels = await pkg.relationships(slidePath);
  const links = new Map<string, string>();
  for (const rel of rels) {
    if (rel.external && rel.type.endsWith("/hyperlink")) links.set(rel.id, rel.target);
  }

  const state: { title?: string; blocks: string[]; tableCount: number } = { blocks: [], tableCount: 0 };
  const cSld = firstChildByLocalName(root, "cSld");
  const spTree = cSld ? firstChildByLocalName(cSld, "spTree") : undefined;
  if (spTree) walkShapeTree(spTree, links, state);

  const notesRel = rels.find((rel) => !rel.external && rel.type.endsWith("/notesSlide"));
  const commentsRel = rels.find((rel) => !rel.external && rel.type.endsWith("/comments"));
  const [notes, comments] = await Promise.all([
    notesRel ? parseSlideNotes(pkg, notesRel.target) : Promise.resolve([]),
    commentsRel ? parseSlideComments(pkg, commentsRel.target, authors) : Promise.resolve([]),
  ]);

  const fallbackTitle = state.blocks[0]?.split("\n")[0]?.replace(/^[-*]\s+/, "").trim();
  const title = (state.title || fallbackTitle || "").slice(0, TITLE_PREVIEW_CHARS);

  return {
    index,
    path: slidePath,
    title,
    hidden,
    blocks: state.blocks,
    notes,
    comments,
    tableCount: state.tableCount,
  };
}

async function loadPresentation(context: ExtractContext): Promise<PresentationModel> {
  if (context.signal.aborted) throw abortError();
  let pkg: OoxmlPackage | undefined;
  try {
    pkg = await openOoxmlPackage(context, PLUGIN_ID, "PPTX");
    const pkgRels = await pkg.relationships();
    const presPath =
      pkgRels.find((rel) => !rel.external && rel.type.endsWith("/officeDocument"))?.target ?? "ppt/presentation.xml";
    const presRoot = await pkg.readXml(presPath);
    const presRels = await pkg.relationships(presPath);
    const relById = new Map(presRels.filter((r) => !r.external).map((r) => [r.id, r.target]));

    const slidePaths: string[] = [];
    const sldIdLst = firstChildByLocalName(presRoot, "sldIdLst");
    if (sldIdLst) {
      for (const sldId of childrenByLocalName(sldIdLst, "sldId")) {
        const relId = relIdOf(sldId);
        const target = relId ? relById.get(relId) : undefined;
        if (target) slidePaths.push(target);
      }
    }
    if (slidePaths.length === 0) {
      const fallback = pkg
        .entries()
        .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
        .sort((a, b) => Number(a.match(/\d+/)?.[0] ?? 0) - Number(b.match(/\d+/)?.[0] ?? 0));
      slidePaths.push(...fallback);
    }

    const [properties, authors] = await Promise.all([pkg.readProperties(), parseCommentAuthors(pkg, presRels)]);
    const slides: SlideSummary[] = [];
    for (let i = 0; i < slidePaths.length; i += 1) {
      if (context.signal.aborted) throw abortError();
      slides.push(await parseSlide(pkg, slidePaths[i]!, i, authors));
    }

    return {
      properties,
      slideSize: formatSlideSize(presRoot),
      slides,
      embeddedFiles: pkg.embeddedFiles(),
    };
  } catch (error) {
    return mapOoxmlError(error, PLUGIN_ID, "PPTX");
  } finally {
    await pkg?.dispose();
  }
}

function slideMarkdown(slide: SlideSummary): string {
  const num = slide.index + 1;
  const heading = slide.title ? `## Slide ${num}: ${slide.title}` : `## Slide ${num}`;
  const parts = [slide.hidden ? `${heading} (hidden)` : heading];
  if (slide.blocks.length > 0) parts.push(...slide.blocks);
  else if (!slide.title) parts.push("(no text on this slide)");

  if (slide.notes.length > 0) {
    parts.push("### Speaker notes", slide.notes.join("\n\n"));
  }
  if (slide.comments.length > 0) {
    const commentLines = slide.comments.map((cm) => {
      const meta = cm.date ? `${cm.author}, ${cm.date}` : cm.author;
      return `- **${meta}**: ${cm.text}`;
    });
    parts.push("### Comments", commentLines.join("\n"));
  }
  return parts.join("\n\n");
}

async function openPowerPointSession(context: ExtractContext): Promise<ExtractorSession> {
  const deck = await loadPresentation(context);
  const fileName = context.file.name;
  const fileSize = context.source.size;

  return {
    async inspect(signal: AbortSignal): Promise<InspectPayload> {
      if (signal.aborted) throw abortError();
      const entryList = embeddedEntryTargets(deck.embeddedFiles);
      return {
        metadata: {
          title: deck.properties.title ?? null,
          author: deck.properties.creator ?? null,
          subject: deck.properties.subject ?? null,
          description: deck.properties.description ?? null,
          lastModifiedBy: deck.properties.lastModifiedBy ?? null,
          created: deck.properties.created ?? null,
          modified: deck.properties.modified ?? null,
          application: deck.properties.application ?? null,
          slideCount: deck.slides.length,
          slideSize: deck.slideSize,
          notesCount: deck.slides.filter((s) => s.notes.length > 0).length,
          tableCount: deck.slides.reduce((sum, s) => sum + s.tableCount, 0),
          commentCount: deck.slides.reduce((sum, s) => sum + s.comments.length, 0),
          embeddedFileCount: deck.embeddedFiles.length,
          sizeBytes: fileSize,
        },
        targets: [
          ...deck.slides.map((slide) => ({
            id: `slide:${slide.index + 1}`,
            title: slide.title ? `Slide ${slide.index + 1}: ${slide.title}` : `Slide ${slide.index + 1}`,
            kind: "slide",
            size: slide.blocks.length + slide.notes.length + slide.comments.length,
          })),
          ...entryList.targets,
        ],
        ...(entryList.truncated ? { targetsTruncated: true } : {}),
      };
    },

    async read(params: ReadParams, signal: AbortSignal): Promise<ReadResult> {
      if (signal.aborted) throw abortError();
      const fields: Record<string, string> = {};
      if (deck.properties.creator) fields.Author = deck.properties.creator;
      if (deck.properties.subject) fields.Subject = deck.properties.subject;
      if (deck.slideSize) fields["Slide size"] = deck.slideSize;
      fields.Slides = String(deck.slides.length);

      return readPagedTextDocument(
        {
          pageCount: deck.slides.length,
          targetPrefix: "slide",
          header: () => markdownDocumentHeader(deck.properties.title || fileName, fields),
          page: async (index) => slideMarkdown(deck.slides[index]!),
        },
        params,
        PLUGIN_ID,
      );
    },

    openEntry: (params, signal) => readEmbeddedEntry({ ...context, signal }, params, PLUGIN_ID, "PPTX"),
    dispose() {},
  };
}

const powerpointExtractor: StructuredExtractor = createSessionExtractor(openPowerPointSession, { openEntry: true });

export default powerpointExtractor;

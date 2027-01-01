import { abortError } from "@anyfile/viewer-protocol";
import {
  attrByLocalName,
  childElements,
  childrenByLocalName,
  descendantsByLocalName,
  firstChildByLocalName,
  localNameOf,
  relIdOf,
  type OoxmlPackage,
  type OoxmlRelationship,
} from "@anyfile/word-viewer/ooxml";

export interface SlideComment {
  readonly author: string;
  readonly date?: string;
  readonly text: string;
}

export interface SlideAnnotations {
  readonly notes: readonly string[];
  readonly comments: readonly SlideComment[];
}

const IGNORED_NOTE_PLACEHOLDERS = new Set(["sldnum", "hdr", "ftr", "dt", "sldimg"]);

/** Placeholder type of a slide shape (`title`, `body`, `sldnum`, ...), or `null` for ordinary shapes. */
export function placeholderTypeOf(shape: Element): string | null {
  const nvSpPr = firstChildByLocalName(shape, "nvSpPr");
  const nvPr = nvSpPr ? firstChildByLocalName(nvSpPr, "nvPr") : undefined;
  const ph = nvPr ? firstChildByLocalName(nvPr, "ph") : undefined;
  return ph ? (attrByLocalName(ph, "type")?.toLowerCase() ?? "body") : null;
}

export function resolvePresentationPath(presRels: readonly OoxmlRelationship[]): string {
  return (
    presRels.find((rel) => !rel.external && rel.type.endsWith("/officeDocument"))?.target ??
    "ppt/presentation.xml"
  );
}

/** Slide part paths in presentation order, falling back to numeric `slideN.xml` ordering. */
export function resolveSlidePaths(
  pkg: OoxmlPackage,
  presRoot: Element,
  presRels: readonly OoxmlRelationship[],
): string[] {
  const relById = new Map(presRels.filter((rel) => !rel.external).map((rel) => [rel.id, rel.target]));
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
  return slidePaths;
}

export async function readCommentAuthors(
  pkg: OoxmlPackage,
  presRels: readonly OoxmlRelationship[],
): Promise<ReadonlyMap<string, string>> {
  const target =
    presRels.find((rel) => !rel.external && rel.type.endsWith("/commentAuthors"))?.target ??
    "ppt/commentAuthors.xml";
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

function parseSlideNotes(root: Element, extractLines: (txBody: Element) => string[]): string[] {
  const cSld = firstChildByLocalName(root, "cSld");
  const spTree = cSld ? firstChildByLocalName(cSld, "spTree") : undefined;
  if (!spTree) return [];
  const lines: string[] = [];
  for (const sp of descendantsByLocalName(spTree, "sp")) {
    const phType = placeholderTypeOf(sp);
    if (phType && IGNORED_NOTE_PLACEHOLDERS.has(phType)) continue;
    const txBody = firstChildByLocalName(sp, "txBody");
    if (!txBody) continue;
    lines.push(...extractLines(txBody));
  }
  return lines;
}

function parseSlideComments(root: Element, authors: ReadonlyMap<string, string>): SlideComment[] {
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

/**
 * Speaker notes and comments attached to one slide. `extractLines` lets the extractor reuse
 * its hyperlink/bullet-aware paragraph extraction while the browser viewer keeps plain text.
 */
export async function readSlideAnnotations(
  pkg: OoxmlPackage,
  slideRels: readonly OoxmlRelationship[],
  authors: ReadonlyMap<string, string>,
  extractLines: (txBody: Element) => string[],
): Promise<SlideAnnotations> {
  const notesRel = slideRels.find((rel) => !rel.external && rel.type.endsWith("/notesSlide"));
  const commentsRel = slideRels.find((rel) => !rel.external && rel.type.endsWith("/comments"));
  const [notesRoot, commentsRoot] = await Promise.all([
    notesRel ? pkg.readOptionalXml(notesRel.target) : Promise.resolve(null),
    commentsRel ? pkg.readOptionalXml(commentsRel.target) : Promise.resolve(null),
  ]);
  return {
    notes: notesRoot ? parseSlideNotes(notesRoot, extractLines) : [],
    comments: commentsRoot ? parseSlideComments(commentsRoot, authors) : [],
  };
}

/** Plain-text paragraph extraction for the browser viewer: one line per drawing paragraph. */
export function plainTextLines(txBody: Element): string[] {
  const lines: string[] = [];
  for (const p of childrenByLocalName(txBody, "p")) {
    const parts: string[] = [];
    for (const child of childElements(p)) {
      const name = localNameOf(child);
      if (name === "r" || name === "fld") parts.push(firstChildByLocalName(child, "t")?.textContent ?? "");
      else if (name === "br") parts.push("\n");
    }
    const text = parts.join("").trim();
    if (text) lines.push(text);
  }
  return lines;
}

/** Reads every slide's notes/comments in presentation order. */
export async function readPresentationAnnotations(
  pkg: OoxmlPackage,
  signal: AbortSignal,
): Promise<SlideAnnotations[]> {
  if (signal.aborted) throw abortError();
  const pkgRels = await pkg.relationships();
  const presPath = resolvePresentationPath(pkgRels);
  const presRoot = await pkg.readXml(presPath);
  const presRels = await pkg.relationships(presPath);
  const slidePaths = resolveSlidePaths(pkg, presRoot, presRels);
  const authors = await readCommentAuthors(pkg, presRels);
  const annotations: SlideAnnotations[] = [];
  for (const slidePath of slidePaths) {
    if (signal.aborted) throw abortError();
    const rels = await pkg.relationships(slidePath);
    annotations.push(await readSlideAnnotations(pkg, rels, authors, plainTextLines));
  }
  return annotations;
}

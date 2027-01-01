import {
  AgentError,
  abortError,
  createSessionExtractor,
  markdownDocumentHeader,
  type ExtractContext,
  type ExtractorSession,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import {
  attrByLocalName,
  childElements,
  childrenByLocalName,
  embeddedEntryTargets,
  firstChildByLocalName,
  formatMarkdownTable,
  isSafeLinkUrl,
  localNameOf,
  mapOoxmlError,
  openOoxmlPackage,
  paginateMarkdown,
  readEmbeddedEntry,
  relIdOf,
  type OoxmlPackage,
  type OoxmlEmbeddedFile,
  type OoxmlProperties,
  type OoxmlRelationship,
} from "./ooxml";

const PLUGIN_ID = "word-document";
const MAX_OUTLINE_METADATA = 200;
const TITLE_PREVIEW_CHARS = 80;

interface WordComment {
  readonly id: string;
  readonly author: string;
  readonly date?: string;
  readonly text: string;
}

interface WordNote {
  readonly id: string;
  readonly text: string;
}

interface WordTable {
  readonly index: number;
  readonly rows: number;
  readonly cols: number;
  readonly markdown: string;
}

interface WordSection {
  readonly id: string;
  readonly level: number;
  readonly title: string;
  readonly blocks: string[];
}

interface WordDocumentModel {
  readonly properties: OoxmlProperties;
  readonly bodyBlocks: readonly string[];
  readonly sections: readonly WordSection[];
  readonly tables: readonly WordTable[];
  readonly comments: readonly WordComment[];
  readonly footnotes: readonly WordNote[];
  readonly endnotes: readonly WordNote[];
  readonly headersFooters: readonly string[];
  readonly embeddedFiles: readonly OoxmlEmbeddedFile[];
  readonly paragraphCount: number;
}

interface StyleInfo {
  readonly name?: string;
  readonly basedOn?: string;
  readonly outlineLvl?: number;
}

function parseStyles(root: Element | null): ReadonlyMap<string, number> {
  const styles = new Map<string, StyleInfo>();
  if (root) {
    for (const style of childrenByLocalName(root, "style")) {
      const styleId = attrByLocalName(style, "styleId");
      if (!styleId) continue;
      const name = attrByLocalName(firstChildByLocalName(style, "name") ?? style, "val") ?? undefined;
      const basedOnEl = firstChildByLocalName(style, "basedOn");
      const basedOn = basedOnEl ? (attrByLocalName(basedOnEl, "val") ?? undefined) : undefined;
      const pPr = firstChildByLocalName(style, "pPr");
      const outlineEl = pPr ? firstChildByLocalName(pPr, "outlineLvl") : undefined;
      const outlineRaw = outlineEl ? attrByLocalName(outlineEl, "val") : null;
      const outlineNum = outlineRaw !== null && /^\d+$/.test(outlineRaw) ? Number(outlineRaw) : undefined;
      styles.set(styleId, {
        name: firstChildByLocalName(style, "name") ? name : undefined,
        basedOn,
        outlineLvl: outlineNum,
      });
    }
  }

  const headingLevels = new Map<string, number>();
  const resolveLevel = (id: string, seen = new Set<string>()): number | undefined => {
    if (headingLevels.has(id)) return headingLevels.get(id);
    if (seen.has(id)) return undefined;
    seen.add(id);
    const info = styles.get(id);
    if (!info) return undefined;
    let level: number | undefined;
    if (info.outlineLvl !== undefined && info.outlineLvl >= 0 && info.outlineLvl <= 5) {
      level = info.outlineLvl + 1;
    } else {
      const label = info.name ?? id;
      const match = /^heading\s*([1-6])$/i.exec(label.trim()) ?? /^heading\s*([1-6])$/i.exec(id.trim());
      if (match) level = Number(match[1]);
      else if (/^title$/i.test(label.trim())) level = 1;
      else if (info.basedOn) level = resolveLevel(info.basedOn, seen);
    }
    if (level !== undefined) headingLevels.set(id, level);
    return level;
  };

  for (const id of styles.keys()) resolveLevel(id);
  return headingLevels;
}

function parseNumbering(root: Element | null): ReadonlyMap<string, ReadonlyMap<number, boolean>> {
  const abstractFormats = new Map<string, Map<number, boolean>>();
  const numFormats = new Map<string, ReadonlyMap<number, boolean>>();
  if (!root) return numFormats;

  for (const abs of childrenByLocalName(root, "abstractNum")) {
    const absId = attrByLocalName(abs, "abstractNumId");
    if (!absId) continue;
    const levels = new Map<number, boolean>();
    for (const lvl of childrenByLocalName(abs, "lvl")) {
      const ilvlRaw = attrByLocalName(lvl, "ilvl");
      const ilvl = ilvlRaw !== null && /^\d+$/.test(ilvlRaw) ? Number(ilvlRaw) : 0;
      const numFmtEl = firstChildByLocalName(lvl, "numFmt");
      const fmt = (numFmtEl ? attrByLocalName(numFmtEl, "val") : null)?.toLowerCase() ?? "decimal";
      levels.set(ilvl, fmt !== "bullet" && fmt !== "none");
    }
    abstractFormats.set(absId, levels);
  }

  for (const num of childrenByLocalName(root, "num")) {
    const numId = attrByLocalName(num, "numId");
    const absRef = firstChildByLocalName(num, "abstractNumId");
    const absId = absRef ? attrByLocalName(absRef, "val") : null;
    if (!numId || !absId) continue;
    const formats = abstractFormats.get(absId);
    if (formats) numFormats.set(numId, formats);
  }
  return numFormats;
}

function extractInlineText(node: Element, links: ReadonlyMap<string, string>): string {
  const parts: string[] = [];
  for (const child of childElements(node)) {
    const name = localNameOf(child);
    if (name === "r") {
      for (const runChild of childElements(child)) {
        const runName = localNameOf(runChild);
        if (runName === "t") parts.push(runChild.textContent ?? "");
        else if (runName === "tab") parts.push("\t");
        else if (runName === "br" || runName === "cr") parts.push("\n");
        else if (runName === "footnoteReference") {
          const id = attrByLocalName(runChild, "id");
          if (id) parts.push(`[^fn-${id}]`);
        } else if (runName === "endnoteReference") {
          const id = attrByLocalName(runChild, "id");
          if (id) parts.push(`[^en-${id}]`);
        } else if (runName === "commentReference") {
          const id = attrByLocalName(runChild, "id");
          if (id) parts.push(`[comment #${id}]`);
        }
      }
    } else if (name === "hyperlink") {
      const text = extractInlineText(child, links).trim();
      const relId = relIdOf(child);
      const url = relId ? links.get(relId) : undefined;
      if (text && url && isSafeLinkUrl(url)) parts.push(`[${text}](${url})`);
      else if (text) parts.push(text);
    } else if (name === "ins" || name === "smartTag" || name === "fldSimple") {
      parts.push(extractInlineText(child, links));
    } else if (name === "sdt") {
      const content = firstChildByLocalName(child, "sdtContent");
      if (content) parts.push(extractInlineText(content, links));
    }
  }
  return parts.join("");
}

function paragraphHeadingLevel(p: Element, styleHeadings: ReadonlyMap<string, number>): number | undefined {
  const pPr = firstChildByLocalName(p, "pPr");
  if (!pPr) return undefined;
  const outlineEl = firstChildByLocalName(pPr, "outlineLvl");
  const outlineRaw = outlineEl ? attrByLocalName(outlineEl, "val") : null;
  if (outlineRaw !== null && /^\d+$/.test(outlineRaw)) {
    const level = Number(outlineRaw);
    if (level >= 0 && level <= 5) return level + 1;
  }
  const styleEl = firstChildByLocalName(pPr, "pStyle");
  const styleId = styleEl ? attrByLocalName(styleEl, "val") : null;
  if (!styleId) return undefined;
  if (styleHeadings.has(styleId)) return styleHeadings.get(styleId);
  const directMatch = /^heading\s*([1-6])$/i.exec(styleId.trim());
  return directMatch ? Number(directMatch[1]) : undefined;
}

function paragraphListPrefix(p: Element, numbering: ReadonlyMap<string, ReadonlyMap<number, boolean>>): string {
  const pPr = firstChildByLocalName(p, "pPr");
  const numPr = pPr ? firstChildByLocalName(pPr, "numPr") : undefined;
  if (!numPr) return "";
  const numIdEl = firstChildByLocalName(numPr, "numId");
  const numId = numIdEl ? attrByLocalName(numIdEl, "val") : null;
  if (!numId || numId === "0") return "";
  const ilvlEl = firstChildByLocalName(numPr, "ilvl");
  const ilvlRaw = ilvlEl ? attrByLocalName(ilvlEl, "val") : null;
  const ilvl = ilvlRaw !== null && /^\d+$/.test(ilvlRaw) ? Math.min(6, Number(ilvlRaw)) : 0;
  const ordered = numbering.get(numId)?.get(ilvl) ?? false;
  return `${"  ".repeat(ilvl)}${ordered ? "1. " : "- "}`;
}

function extractTableRows(tbl: Element, links: ReadonlyMap<string, string>): string[][] {
  const rows: string[][] = [];
  const collectRows = (container: Element) => {
    for (const child of childElements(container)) {
      const name = localNameOf(child);
      if (name === "tr") {
        const cells: string[] = [];
        for (const cell of childrenByLocalName(child, "tc")) {
          const texts: string[] = [];
          for (const cellChild of childElements(cell)) {
            const cn = localNameOf(cellChild);
            if (cn === "p") {
              const t = extractInlineText(cellChild, links).replace(/\s+/g, " ").trim();
              if (t) texts.push(t);
            } else if (cn === "tbl") {
              const nested = extractTableRows(cellChild, links).map((r) => r.join(" / ")).filter(Boolean);
              if (nested.length) texts.push(nested.join("; "));
            }
          }
          cells.push(texts.join(" "));
        }
        if (cells.length > 0) rows.push(cells);
      } else if (name === "sdt") {
        const content = firstChildByLocalName(child, "sdtContent");
        if (content) collectRows(content);
      }
    }
  };
  collectRows(tbl);
  return rows;
}

function extractPlainParagraphs(root: Element, links: ReadonlyMap<string, string>): string[] {
  const lines: string[] = [];
  for (const child of childElements(root)) {
    const name = localNameOf(child);
    if (name === "p") {
      const text = extractInlineText(child, links).trim();
      if (text) lines.push(text);
    } else if (name === "tbl") {
      const md = formatMarkdownTable(extractTableRows(child, links));
      if (md) lines.push(md);
    }
  }
  return lines;
}

async function parseComments(pkg: OoxmlPackage, rels: readonly OoxmlRelationship[]): Promise<WordComment[]> {
  const target = rels.find((rel) => !rel.external && rel.type.endsWith("/comments"))?.target ?? "word/comments.xml";
  const root = await pkg.readOptionalXml(target);
  if (!root) return [];
  const emptyLinks = new Map<string, string>();
  const comments: WordComment[] = [];
  for (const el of childrenByLocalName(root, "comment")) {
    const id = attrByLocalName(el, "id") ?? String(comments.length + 1);
    const author = attrByLocalName(el, "author")?.trim() || "Unknown";
    const date = attrByLocalName(el, "date")?.trim() || undefined;
    const text = extractPlainParagraphs(el, emptyLinks).join(" ").trim();
    if (text) comments.push({ id, author, date, text });
  }
  return comments;
}

async function parseNotes(
  pkg: OoxmlPackage,
  rels: readonly OoxmlRelationship[],
  relSuffix: string,
  fallbackPath: string,
  tagName: string,
): Promise<WordNote[]> {
  const target = rels.find((rel) => !rel.external && rel.type.endsWith(relSuffix))?.target ?? fallbackPath;
  const root = await pkg.readOptionalXml(target);
  if (!root) return [];
  const emptyLinks = new Map<string, string>();
  const notes: WordNote[] = [];
  for (const el of childrenByLocalName(root, tagName)) {
    const type = attrByLocalName(el, "type")?.toLowerCase();
    if (type === "separator" || type === "continuationseparator" || type === "continuationnotice") continue;
    const id = attrByLocalName(el, "id");
    if (!id || Number(id) < 0) continue;
    const text = extractPlainParagraphs(el, emptyLinks).join(" ").trim();
    if (text) notes.push({ id, text });
  }
  return notes;
}

async function parseHeadersFooters(pkg: OoxmlPackage, rels: readonly OoxmlRelationship[]): Promise<string[]> {
  const emptyLinks = new Map<string, string>();
  const seen = new Set<string>();
  const items: string[] = [];
  for (const rel of rels) {
    if (rel.external) continue;
    const isHeader = rel.type.endsWith("/header");
    const isFooter = rel.type.endsWith("/footer");
    if (!isHeader && !isFooter) continue;
    const root = await pkg.readOptionalXml(rel.target);
    if (!root) continue;
    const text = extractPlainParagraphs(root, emptyLinks).join(" | ").trim();
    if (!text) continue;
    const labeled = `${isHeader ? "Header" : "Footer"}: ${text}`;
    if (!seen.has(labeled)) {
      seen.add(labeled);
      items.push(labeled);
    }
  }
  return items;
}

async function loadWordDocument(context: ExtractContext): Promise<WordDocumentModel> {
  if (context.signal.aborted) throw abortError();
  let pkg: OoxmlPackage | undefined;
  try {
    pkg = await openOoxmlPackage(context, PLUGIN_ID, "DOCX");
    const pkgRels = await pkg.relationships();
    const docPath =
      pkgRels.find((rel) => !rel.external && rel.type.endsWith("/officeDocument"))?.target ?? "word/document.xml";
    const docRoot = await pkg.readXml(docPath);
    const body = firstChildByLocalName(docRoot, "body");
    if (!body) {
      throw new AgentError("invalid-file", "DOCX document is missing a body element.", { pluginId: PLUGIN_ID });
    }

    const docRels = await pkg.relationships(docPath);
    const links = new Map<string, string>();
    for (const rel of docRels) {
      if (rel.external && rel.type.endsWith("/hyperlink")) links.set(rel.id, rel.target);
    }

    const stylesTarget = docRels.find((r) => !r.external && r.type.endsWith("/styles"))?.target ?? "word/styles.xml";
    const numberingTarget =
      docRels.find((r) => !r.external && r.type.endsWith("/numbering"))?.target ?? "word/numbering.xml";

    const [properties, stylesRoot, numberingRoot, comments, footnotes, endnotes, headersFooters] = await Promise.all([
      pkg.readProperties(),
      pkg.readOptionalXml(stylesTarget),
      pkg.readOptionalXml(numberingTarget),
      parseComments(pkg, docRels),
      parseNotes(pkg, docRels, "/footnotes", "word/footnotes.xml", "footnote"),
      parseNotes(pkg, docRels, "/endnotes", "word/endnotes.xml", "endnote"),
      parseHeadersFooters(pkg, docRels),
    ]);

    const styleHeadings = parseStyles(stylesRoot);
    const numbering = parseNumbering(numberingRoot);

    const bodyBlocks: string[] = [];
    const sections: WordSection[] = [];
    const tables: WordTable[] = [];
    let currentSection: WordSection | undefined;
    let paragraphCount = 0;

    const pushBlock = (block: string) => {
      bodyBlocks.push(block);
      currentSection?.blocks.push(block);
    };

    const walkBlocks = (container: Element) => {
      for (const child of childElements(container)) {
        const name = localNameOf(child);
        if (name === "p") {
          const text = extractInlineText(child, links).trim();
          if (!text) continue;
          paragraphCount += 1;
          const level = paragraphHeadingLevel(child, styleHeadings);
          if (level !== undefined) {
            const cleanTitle = text.replace(/\s+/g, " ");
            const headingLine = `${"#".repeat(level)} ${cleanTitle}`;
            currentSection = {
              id: `section:${sections.length + 1}`,
              level,
              title: cleanTitle,
              blocks: [headingLine],
            };
            sections.push(currentSection);
            bodyBlocks.push(headingLine);
          } else {
            const prefix = paragraphListPrefix(child, numbering);
            pushBlock(prefix ? `${prefix}${text}` : text);
          }
        } else if (name === "tbl") {
          const rows = extractTableRows(child, links);
          const md = formatMarkdownTable(rows);
          if (!md) continue;
          const cols = rows.reduce((max, row) => Math.max(max, row.length), 0);
          tables.push({ index: tables.length + 1, rows: rows.length, cols, markdown: md });
          pushBlock(md);
        } else if (name === "sdt") {
          const content = firstChildByLocalName(child, "sdtContent");
          if (content) walkBlocks(content);
        }
      }
    };

    walkBlocks(body);

    return {
      properties,
      bodyBlocks,
      sections,
      tables,
      comments,
      footnotes,
      endnotes,
      headersFooters,
      embeddedFiles: pkg.embeddedFiles(),
      paragraphCount,
    };
  } catch (error) {
    return mapOoxmlError(error, PLUGIN_ID, "DOCX");
  } finally {
    await pkg?.dispose();
  }
}

function formatCommentsMarkdown(comments: readonly WordComment[]): string {
  const lines = ["## Comments", ""];
  for (const comment of comments) {
    const meta = comment.date ? `${comment.author}, ${comment.date}` : comment.author;
    lines.push(`- **#${comment.id}** (${meta}): ${comment.text}`);
  }
  return lines.join("\n");
}

function formatNotesMarkdown(heading: string, prefix: string, notes: readonly WordNote[]): string {
  const lines = [`## ${heading}`, ""];
  for (const note of notes) {
    lines.push(`- [^${prefix}-${note.id}]: ${note.text}`);
  }
  return lines.join("\n");
}

function formatFullDocument(doc: WordDocumentModel, fileName: string): string {
  const fields: Record<string, string> = {};
  if (doc.properties.creator) fields.Author = doc.properties.creator;
  if (doc.properties.subject) fields.Subject = doc.properties.subject;
  if (doc.properties.modified) fields.Modified = doc.properties.modified;
  fields.Paragraphs = String(doc.paragraphCount);
  if (doc.tables.length) fields.Tables = String(doc.tables.length);
  if (doc.comments.length) fields.Comments = String(doc.comments.length);

  const parts = [markdownDocumentHeader(doc.properties.title || fileName, fields)];
  if (doc.bodyBlocks.length > 0) parts.push(doc.bodyBlocks.join("\n\n"));
  else parts.push("(no text found)");
  if (doc.footnotes.length > 0) parts.push(formatNotesMarkdown("Footnotes", "fn", doc.footnotes));
  if (doc.endnotes.length > 0) parts.push(formatNotesMarkdown("Endnotes", "en", doc.endnotes));
  if (doc.comments.length > 0) parts.push(formatCommentsMarkdown(doc.comments));
  return parts.join("\n\n");
}

function buildTargets(doc: WordDocumentModel): TargetEntry[] {
  const targets: TargetEntry[] = [
    { id: "document", title: "Full document", kind: "document", size: doc.paragraphCount },
  ];
  if (doc.sections.length > 0) {
    targets.push({ id: "outline", title: `Outline (${doc.sections.length} headings)`, kind: "outline", size: doc.sections.length });
    for (const section of doc.sections) {
      targets.push({
        id: section.id,
        title: section.title.slice(0, TITLE_PREVIEW_CHARS),
        kind: "section",
        size: section.blocks.length,
      });
    }
  }
  for (const table of doc.tables) {
    targets.push({
      id: `table:${table.index}`,
      title: `Table ${table.index} (${table.rows}×${table.cols})`,
      kind: "table",
      size: table.rows,
    });
  }
  if (doc.comments.length > 0) {
    targets.push({ id: "comments", title: `Comments (${doc.comments.length})`, kind: "comments", size: doc.comments.length });
  }
  if (doc.footnotes.length > 0) {
    targets.push({ id: "footnotes", title: `Footnotes (${doc.footnotes.length})`, kind: "footnotes", size: doc.footnotes.length });
  }
  if (doc.endnotes.length > 0) {
    targets.push({ id: "endnotes", title: `Endnotes (${doc.endnotes.length})`, kind: "endnotes", size: doc.endnotes.length });
  }
  if (doc.headersFooters.length > 0) {
    targets.push({
      id: "headers-footers",
      title: `Headers & footers (${doc.headersFooters.length})`,
      kind: "section",
      size: doc.headersFooters.length,
    });
  }
  return targets;
}

async function openWordSession(context: ExtractContext): Promise<ExtractorSession> {
  const doc = await loadWordDocument(context);
  const fileName = context.file.name;
  const fileSize = context.source.size;

  return {
    async inspect(signal: AbortSignal): Promise<InspectPayload> {
      if (signal.aborted) throw abortError();
      const entryList = embeddedEntryTargets(doc.embeddedFiles);
      return {
        metadata: {
          title: doc.properties.title ?? null,
          author: doc.properties.creator ?? null,
          subject: doc.properties.subject ?? null,
          description: doc.properties.description ?? null,
          keywords: doc.properties.keywords ?? null,
          lastModifiedBy: doc.properties.lastModifiedBy ?? null,
          created: doc.properties.created ?? null,
          modified: doc.properties.modified ?? null,
          application: doc.properties.application ?? null,
          headingCount: doc.sections.length,
          paragraphCount: doc.paragraphCount,
          tableCount: doc.tables.length,
          commentCount: doc.comments.length,
          footnoteCount: doc.footnotes.length,
          endnoteCount: doc.endnotes.length,
          embeddedFileCount: doc.embeddedFiles.length,
          outline: doc.sections.slice(0, MAX_OUTLINE_METADATA).map((section) => ({
            level: section.level,
            title: section.title,
            targetId: section.id,
          })),
          sizeBytes: fileSize,
        },
        targets: [...buildTargets(doc), ...entryList.targets],
        ...(entryList.truncated ? { targetsTruncated: true } : {}),
      };
    },

    async read(params: ReadParams, signal: AbortSignal): Promise<ReadResult> {
      if (signal.aborted) throw abortError();
      const target = params.target ?? "document";
      let text: string;
      if (target === "document") {
        text = formatFullDocument(doc, fileName);
      } else if (target === "outline" && doc.sections.length > 0) {
        text = ["# Document Outline", "", ...doc.sections.map((s) => `${"  ".repeat(Math.max(0, s.level - 1))}- ${s.title} (\`${s.id}\`)`)].join("\n");
      } else if (target === "comments" && doc.comments.length > 0) {
        text = formatCommentsMarkdown(doc.comments);
      } else if (target === "footnotes" && doc.footnotes.length > 0) {
        text = formatNotesMarkdown("Footnotes", "fn", doc.footnotes);
      } else if (target === "endnotes" && doc.endnotes.length > 0) {
        text = formatNotesMarkdown("Endnotes", "en", doc.endnotes);
      } else if (target === "headers-footers" && doc.headersFooters.length > 0) {
        text = ["## Headers & Footers", "", ...doc.headersFooters.map((line) => `- ${line}`)].join("\n");
      } else {
        const section = doc.sections.find((s) => s.id === target);
        if (section) {
          text = section.blocks.join("\n\n");
        } else {
          const tableMatch = /^table:([1-9]\d*)$/.exec(target);
          const table = tableMatch ? doc.tables[Number(tableMatch[1]) - 1] : undefined;
          if (table) {
            text = [`## Table ${table.index}`, "", table.markdown].join("\n");
          } else {
            throw new AgentError("target-not-found", `Word target not found: "${target}".`, { pluginId: PLUGIN_ID });
          }
        }
      }
      return paginateMarkdown(text, params, PLUGIN_ID);
    },

    openEntry: (params, signal) => readEmbeddedEntry({ ...context, signal }, params, PLUGIN_ID, "DOCX"),
    dispose() {},
  };
}

const wordExtractor: StructuredExtractor = createSessionExtractor(openWordSession, { openEntry: true });

export default wordExtractor;

import {
  AgentError,
  HARD_READ_MAX_BYTES,
  abortError,
  createSessionExtractor,
  escapeMarkdownCell,
  markdownDocumentHeader,
  paginateLines,
  paginateText,
  readPagedTextDocument,
  type ExtractContext,
  type ExtractorSession,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import {
  parseOdfDocument,
  type OdfBlock,
  type OdfComment,
  type OdfDocument,
  type OdfInlineRun,
  type OdfNote,
  type OdfPresentationDocument,
  type OdfSlide,
  type OdfTableRow,
  type OdfTextDocument,
} from "./odf-model";
import {
  mapOdfAgentError,
  odfEmbeddedEntryTargets,
  openOdfPackage,
  readOdfEmbeddedEntry,
  type OdfPackage,
} from "./odf-package";

const PLUGIN_ID = "opendocument";
const MAX_OUTLINE_METADATA = 200;
const TITLE_PREVIEW_CHARS = 80;

interface OdtSection {
  readonly id: string;
  readonly level: number;
  readonly title: string;
  readonly blocks: string[];
}

interface OdtTableInfo {
  readonly index: number;
  readonly rows: number;
  readonly cols: number;
  readonly markdown: string;
}

function runsToMarkdown(runs: readonly OdfInlineRun[]): string {
  const parts: string[] = [];
  for (const run of runs) {
    if (run.kind === "text") parts.push(run.text);
    else if (run.kind === "link") parts.push(`[${run.text}](${run.href})`);
    else if (run.kind === "break") parts.push("\n");
    else if (run.kind === "noteRef") {
      parts.push(run.noteClass === "endnote" ? `[^en-${run.id}]` : `[^fn-${run.id}]`);
    } else if (run.kind === "commentRef") parts.push(`[comment #${run.index}]`);
    else if (run.kind === "image") parts.push(`[Image: ${run.alt}]`);
  }
  return parts.join("");
}

function tableToMarkdown(rows: readonly OdfTableRow[]): string {
  if (rows.length === 0) return "";
  const colCount = rows.reduce((max, row) => Math.max(max, row.cells.length), 0);
  if (colCount === 0) return "";
  const pad = (row: OdfTableRow) =>
    Array.from({ length: colCount }, (_, i) => escapeMarkdownCell(row.cells[i]?.text ?? ""));
  const header = `| ${pad(rows[0]!).join(" | ")} |`;
  const divider = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  const body = rows.slice(1).map((row) => `| ${pad(row).join(" | ")} |`);
  return [header, divider, ...body].join("\n");
}

function listToMarkdown(ordered: boolean, items: readonly { readonly blocks: readonly OdfBlock[] }[], depth = 0): string {
  const lines: string[] = [];
  const indent = "  ".repeat(depth);
  items.forEach((item, index) => {
    const bullet = ordered ? `${index + 1}. ` : "- ";
    let emittedFirst = false;
    for (const block of item.blocks) {
      if (block.kind === "list") {
        lines.push(listToMarkdown(block.ordered, block.items, depth + 1));
      } else {
        const rendered = blockToMarkdown(block).trim();
        if (!rendered) continue;
        if (!emittedFirst) {
          lines.push(`${indent}${bullet}${rendered}`);
          emittedFirst = true;
        } else {
          lines.push(`${indent}  ${rendered}`);
        }
      }
    }
  });
  return lines.join("\n");
}

function blockToMarkdown(block: OdfBlock): string {
  if (block.kind === "heading") {
    return `${"#".repeat(block.level)} ${runsToMarkdown(block.runs).replace(/\s+/g, " ").trim()}`;
  }
  if (block.kind === "paragraph") return runsToMarkdown(block.runs).trim();
  if (block.kind === "list") return listToMarkdown(block.ordered, block.items);
  if (block.kind === "table") return tableToMarkdown(block.rows);
  return `[Image: ${block.alt}]`;
}

function formatCommentsMarkdown(comments: readonly OdfComment[]): string {
  const lines = ["## Comments", ""];
  for (const comment of comments) {
    const meta = comment.date ? `${comment.author}, ${comment.date}` : comment.author;
    lines.push(`- **#${comment.index}** (${meta}): ${comment.text}`);
  }
  return lines.join("\n");
}

function formatNotesMarkdown(heading: string, prefix: string, notes: readonly OdfNote[]): string {
  const lines = [`## ${heading}`, ""];
  for (const note of notes) lines.push(`- [^${prefix}-${note.id}]: ${note.text}`);
  return lines.join("\n");
}

function buildOdtIndex(doc: OdfTextDocument) {
  const bodyBlocks: string[] = [];
  const sections: OdtSection[] = [];
  const tables: OdtTableInfo[] = [];
  let currentSection: OdtSection | undefined;

  for (const block of doc.blocks) {
    const md = blockToMarkdown(block);
    if (!md) continue;
    if (block.kind === "heading") {
      const cleanTitle = block.plainText.replace(/\s+/g, " ").trim();
      currentSection = {
        id: `section:${sections.length + 1}`,
        level: block.level,
        title: cleanTitle,
        blocks: [md],
      };
      sections.push(currentSection);
      bodyBlocks.push(md);
    } else {
      bodyBlocks.push(md);
      currentSection?.blocks.push(md);
      if (block.kind === "table") {
        const cols = block.rows.reduce((max, row) => Math.max(max, row.cells.length), 0);
        tables.push({ index: tables.length + 1, rows: block.rows.length, cols, markdown: md });
      }
    }
  }

  return { bodyBlocks, sections, tables };
}

function formatOdtFull(doc: OdfTextDocument, bodyBlocks: readonly string[], fileName: string): string {
  const fields: Record<string, string> = {};
  if (doc.meta.creator) fields.Author = doc.meta.creator;
  if (doc.meta.subject) fields.Subject = doc.meta.subject;
  if (doc.meta.modified) fields.Modified = doc.meta.modified;
  fields.Paragraphs = String(doc.paragraphCount);
  if (doc.tableCount) fields.Tables = String(doc.tableCount);
  if (doc.comments.length) fields.Comments = String(doc.comments.length);

  const parts = [markdownDocumentHeader(doc.meta.title || fileName, fields)];
  if (bodyBlocks.length > 0) parts.push(bodyBlocks.join("\n\n"));
  else parts.push("(no text found)");
  if (doc.footnotes.length > 0) parts.push(formatNotesMarkdown("Footnotes", "fn", doc.footnotes));
  if (doc.endnotes.length > 0) parts.push(formatNotesMarkdown("Endnotes", "en", doc.endnotes));
  if (doc.comments.length > 0) parts.push(formatCommentsMarkdown(doc.comments));
  return parts.join("\n\n");
}

function slideMarkdown(slide: OdfSlide): string {
  const num = slide.index + 1;
  const heading = slide.title ? `## Slide ${num}: ${slide.title}` : `## Slide ${num}`;
  const parts = [slide.hidden ? `${heading} (hidden)` : heading];
  const renderedBlocks = slide.blocks.map(blockToMarkdown).filter(Boolean);
  if (renderedBlocks.length > 0) parts.push(...renderedBlocks);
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

function paginateMarkdown(text: string, params: ReadParams): ReadResult {
  const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
  const needle = params.filter?.trim().toLowerCase();
  if (!needle) return paginateText(text, params.cursor, maxBytes, "markdown", PLUGIN_ID);
  const lines = text.split("\n").filter((line) => line.toLowerCase().includes(needle));
  return { contentType: "markdown", ...paginateLines(lines, params.cursor, maxBytes, PLUGIN_ID), filterApplied: true };
}

async function loadDocument(context: ExtractContext): Promise<OdfDocument> {
  if (context.signal.aborted) throw abortError();
  let pkg: OdfPackage | undefined;
  try {
    pkg = await openOdfPackage(context.file, context.signal);
    return await parseOdfDocument(pkg);
  } catch (error) {
    return mapOdfAgentError(error, PLUGIN_ID);
  } finally {
    await pkg?.dispose();
  }
}

function inspectOdt(doc: OdfTextDocument, sizeBytes: number): InspectPayload {
  const { sections, tables } = buildOdtIndex(doc);
  const entryList = odfEmbeddedEntryTargets(doc.embeddedFiles);
  const targets: TargetEntry[] = [
    { id: "document", title: "Full document", kind: "document", size: doc.paragraphCount },
  ];
  if (sections.length > 0) {
    targets.push({ id: "outline", title: `Outline (${sections.length} headings)`, kind: "outline", size: sections.length });
    for (const section of sections) {
      targets.push({
        id: section.id,
        title: section.title.slice(0, TITLE_PREVIEW_CHARS),
        kind: "section",
        size: section.blocks.length,
      });
    }
  }
  for (const table of tables) {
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

  return {
    metadata: {
      format: "odt",
      title: doc.meta.title ?? null,
      author: doc.meta.creator ?? null,
      subject: doc.meta.subject ?? null,
      description: doc.meta.description ?? null,
      keywords: doc.meta.keywords.length > 0 ? doc.meta.keywords : null,
      generator: doc.meta.generator ?? null,
      language: doc.meta.language ?? null,
      created: doc.meta.created ?? null,
      modified: doc.meta.modified ?? null,
      pageSize: doc.pageSize,
      headingCount: sections.length,
      paragraphCount: doc.paragraphCount,
      tableCount: tables.length,
      imageCount: doc.imagePaths.length,
      commentCount: doc.comments.length,
      footnoteCount: doc.footnotes.length,
      endnoteCount: doc.endnotes.length,
      embeddedFileCount: doc.embeddedFiles.length,
      outline: sections.slice(0, MAX_OUTLINE_METADATA).map((s) => ({
        level: s.level,
        title: s.title,
        targetId: s.id,
      })),
      sizeBytes,
    },
    targets: [...targets, ...entryList.targets],
    ...(entryList.truncated ? { targetsTruncated: true } : {}),
  };
}

function inspectOdp(doc: OdfPresentationDocument, sizeBytes: number): InspectPayload {
  const entryList = odfEmbeddedEntryTargets(doc.embeddedFiles);
  return {
    metadata: {
      format: "odp",
      title: doc.meta.title ?? null,
      author: doc.meta.creator ?? null,
      subject: doc.meta.subject ?? null,
      description: doc.meta.description ?? null,
      generator: doc.meta.generator ?? null,
      language: doc.meta.language ?? null,
      created: doc.meta.created ?? null,
      modified: doc.meta.modified ?? null,
      slideCount: doc.slides.length,
      slideSize: doc.pageSize,
      notesCount: doc.slides.filter((s) => s.notes.length > 0).length,
      tableCount: doc.slides.reduce((sum, s) => sum + s.tableCount, 0),
      imageCount: doc.imagePaths.length,
      commentCount: doc.slides.reduce((sum, s) => sum + s.comments.length, 0),
      embeddedFileCount: doc.embeddedFiles.length,
      sizeBytes,
    },
    targets: [
      ...doc.slides.map((slide) => ({
        id: `slide:${slide.index + 1}`,
        title: slide.title ? `Slide ${slide.index + 1}: ${slide.title}` : `Slide ${slide.index + 1}`,
        kind: "slide",
        size: slide.blocks.length + slide.notes.length + slide.comments.length,
      })),
      ...entryList.targets,
    ],
    ...(entryList.truncated ? { targetsTruncated: true } : {}),
  };
}

async function openOdfSession(context: ExtractContext): Promise<ExtractorSession> {
  const doc = await loadDocument(context);
  const fileName = context.file.name;
  const fileSize = context.source.size;
  const odtIndex = doc.kind === "odt" ? buildOdtIndex(doc) : undefined;

  return {
    async inspect(signal: AbortSignal): Promise<InspectPayload> {
      if (signal.aborted) throw abortError();
      return doc.kind === "odt" ? inspectOdt(doc, fileSize) : inspectOdp(doc, fileSize);
    },

    async read(params: ReadParams, signal: AbortSignal): Promise<ReadResult> {
      if (signal.aborted) throw abortError();
      if (doc.kind === "odp") {
        const fields: Record<string, string> = {};
        if (doc.meta.creator) fields.Author = doc.meta.creator;
        if (doc.meta.subject) fields.Subject = doc.meta.subject;
        if (doc.pageSize) fields["Slide size"] = doc.pageSize;
        fields.Slides = String(doc.slides.length);

        return readPagedTextDocument(
          {
            pageCount: doc.slides.length,
            targetPrefix: "slide",
            header: () => markdownDocumentHeader(doc.meta.title || fileName, fields),
            page: async (index) => slideMarkdown(doc.slides[index]!),
          },
          params,
          PLUGIN_ID,
        );
      }

      const { bodyBlocks, sections, tables } = odtIndex!;
      const target = params.target ?? "document";
      let text: string;

      if (target === "document") {
        text = formatOdtFull(doc, bodyBlocks, fileName);
      } else if (target === "outline" && sections.length > 0) {
        text = [
          "# Document Outline",
          "",
          ...sections.map((s) => `${"  ".repeat(Math.max(0, s.level - 1))}- ${s.title} (\`${s.id}\`)`),
        ].join("\n");
      } else if (target === "comments" && doc.comments.length > 0) {
        text = formatCommentsMarkdown(doc.comments);
      } else if (target === "footnotes" && doc.footnotes.length > 0) {
        text = formatNotesMarkdown("Footnotes", "fn", doc.footnotes);
      } else if (target === "endnotes" && doc.endnotes.length > 0) {
        text = formatNotesMarkdown("Endnotes", "en", doc.endnotes);
      } else if (target === "headers-footers" && doc.headersFooters.length > 0) {
        text = ["## Headers & Footers", "", ...doc.headersFooters.map((line) => `- ${line}`)].join("\n");
      } else {
        const section = sections.find((s) => s.id === target);
        if (section) {
          text = section.blocks.join("\n\n");
        } else {
          const tableMatch = /^table:([1-9]\d*)$/.exec(target);
          const table = tableMatch ? tables[Number(tableMatch[1]) - 1] : undefined;
          if (table) {
            text = [`## Table ${table.index}`, "", table.markdown].join("\n");
          } else {
            throw new AgentError("target-not-found", `OpenDocument target not found: "${target}".`, { pluginId: PLUGIN_ID });
          }
        }
      }

      return paginateMarkdown(text, params);
    },

    openEntry: (params, signal) => readOdfEmbeddedEntry(context.file, signal, params, PLUGIN_ID),
    dispose() {},
  };
}

const openDocumentExtractor: StructuredExtractor = createSessionExtractor(openOdfSession, { openEntry: true });

export default openDocumentExtractor;

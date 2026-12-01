import {
  AgentError,
  HARD_READ_MAX_BYTES,
  abortError,
  escapeMarkdownCell,
  markdownDocumentHeader,
  paginateLines,
  paginateText,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import { CfbfError } from "./cfbf";
import { DocParseError } from "./doc";
import {
  MAX_FILE_BYTES,
  type LegacyBlock,
  type LegacyDocument,
  type LegacyMetadata,
  type LegacyPresentation,
  type LegacyRun,
} from "./model";
import { LegacyOfficeInvalidFile, parseLegacyOfficeBytes } from "./parse";
import { PptParseError } from "./ppt";
import { RtfParseError } from "./rtf";

const PLUGIN_ID = "legacy-office";
const TITLE_PREVIEW_CHARS = 80;

function runToMarkdown(run: LegacyRun): string {
  let text = run.text;
  if (!text && run.imageIndex !== undefined) return `[image ${run.imageIndex + 1}]`;
  if (!text) return "";
  if (run.href) text = `[${text}](${run.href})`;
  if (run.bold) text = `**${text}**`;
  if (run.italic) text = `*${text}*`;
  return text;
}

function runsToText(runs: readonly LegacyRun[]): string {
  return runs.map((run) => run.text).join("");
}

function formatMarkdownTable(rows: readonly (readonly (readonly LegacyRun[])[])[]): string {
  if (rows.length === 0) return "";
  const cells = rows.map((row) => row.map((cell) => escapeMarkdownCell(runsToText(cell).replace(/\s+/g, " ").trim())));
  const colCount = cells.reduce((max, row) => Math.max(max, row.length), 0);
  if (colCount === 0) return "";
  const pad = (row: readonly string[]) => Array.from({ length: colCount }, (_, i) => row[i] ?? "");
  const header = `| ${pad(cells[0]!).join(" | ")} |`;
  const divider = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  const body = cells.slice(1).map((row) => `| ${pad(row).join(" | ")} |`);
  return [header, divider, ...body].join("\n");
}

function blockToMarkdown(block: LegacyBlock): string | undefined {
  switch (block.kind) {
    case "heading": {
      const text = runsToText(block.runs).trim();
      return text ? `${"#".repeat(block.level)} ${text}` : undefined;
    }
    case "paragraph": {
      const indent = "  ".repeat(block.listLevel ?? 0);
      const bullet = block.listOrdered ? "1. " : block.listOrdered === false ? "- " : "";
      const text = block.runs.map(runToMarkdown).join("").trim();
      return text ? `${indent}${bullet}${text}` : undefined;
    }
    case "table":
      return formatMarkdownTable(block.rows) || undefined;
    case "page-break":
      return "---";
    default:
      return undefined;
  }
}

function blocksToMarkdown(blocks: readonly LegacyBlock[]): string[] {
  const lines: string[] = [];
  for (const block of blocks) {
    const line = blockToMarkdown(block);
    if (line) lines.push(line);
  }
  return lines;
}

function countTables(blocks: readonly LegacyBlock[]): number {
  return blocks.reduce((n, b) => n + (b.kind === "table" ? 1 : 0), 0);
}

function countParagraphs(blocks: readonly LegacyBlock[]): number {
  return blocks.reduce((n, b) => n + (b.kind === "paragraph" || b.kind === "heading" ? 1 : 0), 0);
}

function metadataFields(meta: LegacyMetadata): Record<string, string> {
  const fields: Record<string, string> = {};
  if (meta.author) fields.Author = meta.author;
  if (meta.subject) fields.Subject = meta.subject;
  if (meta.company) fields.Company = meta.company;
  if (meta.keywords) fields.Keywords = meta.keywords;
  if (meta.created) fields.Created = meta.created;
  if (meta.modified) fields.Modified = meta.modified;
  return fields;
}

// --- Document (DOC / RTF) ---

interface DocumentSection {
  readonly id: string;
  readonly level: number;
  readonly title: string;
  readonly lines: string[];
}

interface DocumentView {
  readonly kind: "document";
  readonly doc: LegacyDocument;
  readonly sections: readonly DocumentSection[];
  readonly tableMarks: ReadonlyMap<number, string>;
}

function buildDocumentView(doc: LegacyDocument): DocumentView {
  const sections: DocumentSection[] = [];
  const tableMarks = new Map<number, string>();
  let current: DocumentSection | undefined;
  let tableCount = 0;

  for (const block of doc.blocks) {
    const line = blockToMarkdown(block);
    if (block.kind === "heading") {
      const title = runsToText(block.runs).trim().replace(/\s+/g, " ") || `Section ${sections.length + 1}`;
      current = { id: `section:${sections.length + 1}`, level: block.level, title, lines: [line!] };
      sections.push(current);
      continue;
    }
    if (block.kind === "table") {
      tableCount += 1;
      const id = `table:${tableCount}`;
      tableMarks.set(tableCount, id);
      if (line) {
        if (current) current.lines.push(line);
      }
      continue;
    }
    if (line && current) current.lines.push(line);
  }

  return { kind: "document", doc, sections, tableMarks };
}

function documentFullMarkdown(view: DocumentView, fileName: string): string {
  const { doc } = view;
  const fields = metadataFields(doc.metadata);
  fields.Paragraphs = String(countParagraphs(doc.blocks));
  fields.Tables = String(countTables(doc.blocks));
  if (doc.images.length) fields.Images = String(doc.images.length);
  const parts = [markdownDocumentHeader(doc.metadata.title || fileName, fields)];
  const body = blocksToMarkdown(doc.blocks);
  parts.push(body.length ? body.join("\n\n") : "(no text found)");
  if (doc.footnotes.length) {
    const notes = blocksToMarkdown(doc.footnotes);
    if (notes.length) parts.push(["## Footnotes", "", ...notes.map((n) => `- ${n}`)].join("\n"));
  }
  return parts.join("\n\n");
}

// --- Presentation (PPT) ---

function presentationFullMarkdown(doc: LegacyPresentation, fileName: string): string {
  const fields = metadataFields(doc.metadata);
  fields.Slides = String(doc.slides.length);
  if (doc.images.length) fields.Images = String(doc.images.length);
  const parts = [markdownDocumentHeader(doc.metadata.title || fileName, fields)];
  for (const slide of doc.slides) {
    parts.push(`## Slide ${slide.index}${slide.title ? `: ${slide.title}` : ""}`);
    const fromShapes = blocksToMarkdown(slide.shapes.flatMap((shape) => shape.paragraphs));
    const blocks = fromShapes.length ? fromShapes : blocksToMarkdown(slide.fallbackParagraphs);
    parts.push(blocks.length ? blocks.join("\n\n") : "(no text)");
    const notes = blocksToMarkdown(slide.notes);
    if (notes.length) parts.push(["**Notes**", "", ...notes].join("\n\n"));
  }
  return parts.join("\n\n");
}

// --- Loading ---

async function readBytes(context: ExtractContext): Promise<Uint8Array> {
  if (context.signal.aborted) throw abortError();
  const size = context.file.size;
  if (size > MAX_FILE_BYTES) {
    throw new AgentError("resource-limit", `The file exceeds the legacy Office size limit (${MAX_FILE_BYTES} bytes).`, {
      pluginId: PLUGIN_ID,
    });
  }
  const bytes = await context.source.read(0, size, context.signal);
  if (context.signal.aborted) throw abortError();
  return bytes;
}

async function loadModel(context: ExtractContext) {
  const bytes = await readBytes(context);
  try {
    return parseLegacyOfficeBytes(bytes, context.file.name);
  } catch (error) {
    if (error instanceof AgentError) throw error;
    if (
      error instanceof LegacyOfficeInvalidFile ||
      error instanceof CfbfError ||
      error instanceof DocParseError ||
      error instanceof PptParseError ||
      error instanceof RtfParseError
    ) {
      const code = (error as { code?: string }).code === "resource-limit" ? "resource-limit" : "invalid-file";
      throw new AgentError(code, `Legacy Office: ${error.message}`, { pluginId: PLUGIN_ID, cause: error });
    }
    throw new AgentError("invalid-file", "The file is not a readable legacy Office document.", { pluginId: PLUGIN_ID, cause: error });
  }
}

// --- Targets & inspect ---

function documentTargets(view: DocumentView): TargetEntry[] {
  const { doc } = view;
  const targets: TargetEntry[] = [
    { id: "document", title: "Full document", kind: "document", size: countParagraphs(doc.blocks) },
  ];
  if (view.sections.length) {
    targets.push({ id: "outline", title: `Outline (${view.sections.length} headings)`, kind: "outline", size: view.sections.length });
    for (const section of view.sections) {
      targets.push({ id: section.id, title: section.title.slice(0, TITLE_PREVIEW_CHARS), kind: "section", size: section.lines.length });
    }
  }
  const tables = countTables(doc.blocks);
  for (let i = 1; i <= tables; i += 1) {
    targets.push({ id: `table:${i}`, title: `Table ${i}`, kind: "table", size: 1 });
  }
  if (doc.footnotes.length) {
    targets.push({ id: "footnotes", title: `Footnotes (${doc.footnotes.length})`, kind: "footnotes", size: doc.footnotes.length });
  }
  return targets;
}

function presentationTargets(doc: LegacyPresentation): TargetEntry[] {
  const targets: TargetEntry[] = [
    { id: "document", title: "Full presentation", kind: "document", size: doc.slides.length },
    { id: "outline", title: `Outline (${doc.slides.length} slides)`, kind: "outline", size: doc.slides.length },
  ];
  for (const slide of doc.slides) {
    targets.push({
      id: `slide:${slide.index}`,
      title: `Slide ${slide.index}${slide.title ? `: ${slide.title}` : ""}`.slice(0, TITLE_PREVIEW_CHARS + 8),
      kind: "slide",
      size: 1,
    });
  }
  return targets;
}

function documentInspectMetadata(view: DocumentView, context: ExtractContext): Record<string, string | number | boolean | null> {
  const { doc } = view;
  return {
    title: doc.metadata.title ?? null,
    author: doc.metadata.author ?? null,
    subject: doc.metadata.subject ?? null,
    company: doc.metadata.company ?? null,
    keywords: doc.metadata.keywords ?? null,
    created: doc.metadata.created ?? null,
    modified: doc.metadata.modified ?? null,
    format: doc.format,
    headingCount: view.sections.length,
    paragraphCount: countParagraphs(doc.blocks),
    tableCount: countTables(doc.blocks),
    imageCount: doc.images.length,
    truncated: Boolean(doc.truncated),
    sizeBytes: context.source.size,
  };
}

function readDocument(view: DocumentView, params: ReadParams, fileName: string): ReadResult {
  const target = params.target ?? "document";
  let text: string;
  if (target === "document") {
    text = documentFullMarkdown(view, fileName);
  } else if (target === "outline") {
    text = ["# Document Outline", "", ...view.sections.map((s) => `${"  ".repeat(Math.max(0, s.level - 1))}- ${s.title} (\`${s.id}\`)`)].join("\n");
  } else if (target === "footnotes") {
    text = ["## Footnotes", "", ...blocksToMarkdown(view.doc.footnotes).map((n) => `- ${n}`)].join("\n");
  } else if (view.sections.some((s) => s.id === target)) {
    const section = view.sections.find((s) => s.id === target)!;
    text = section.lines.join("\n\n");
  } else {
    const tableMatch = /^table:([1-9]\d*)$/.exec(target);
    if (tableMatch && view.tableMarks.has(Number(tableMatch[1]))) {
      const index = Number(tableMatch[1]);
      let count = 0;
      let found: LegacyBlock | undefined;
      for (const block of view.doc.blocks) {
        if (block.kind !== "table") continue;
        count += 1;
        if (count === index) {
          found = block;
          break;
        }
      }
      text = found ? [`## Table ${index}`, "", blockToMarkdown(found) ?? ""].join("\n") : "";
    } else {
      throw new AgentError("target-not-found", `Legacy Office target not found: "${target}".`, { pluginId: PLUGIN_ID });
    }
  }
  return paginateMarkdown(text, params, PLUGIN_ID);
}

function readPresentation(doc: LegacyPresentation, params: ReadParams, fileName: string): ReadResult {
  const target = params.target ?? "document";
  let text: string;
  if (target === "document") {
    text = presentationFullMarkdown(doc, fileName);
  } else if (target === "outline") {
    text = ["# Presentation Outline", "", ...doc.slides.map((s) => `- Slide ${s.index}${s.title ? `: ${s.title}` : ""} (\`slide:${s.index}\`)`)].join("\n");
  } else {
    const match = /^slide:([1-9]\d*)$/.exec(target);
    const slide = match ? doc.slides.find((s) => s.index === Number(match[1])) : undefined;
    if (!slide) {
      throw new AgentError("target-not-found", `Legacy Office target not found: "${target}".`, { pluginId: PLUGIN_ID });
    }
    const blocks = blocksToMarkdown(slide.shapes.flatMap((shape) => shape.paragraphs));
    const body = blocks.length ? blocks : blocksToMarkdown(slide.fallbackParagraphs);
    const parts = [`## Slide ${slide.index}${slide.title ? `: ${slide.title}` : ""}`, body.join("\n\n") || "(no text)"];
    const notes = blocksToMarkdown(slide.notes);
    if (notes.length) parts.push(["**Notes**", "", ...notes].join("\n\n"));
    text = parts.join("\n\n");
  }
  return paginateMarkdown(text, params, PLUGIN_ID);
}

function paginateMarkdown(text: string, params: ReadParams, pluginId: string): ReadResult {
  const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
  const needle = params.filter?.trim().toLowerCase();
  if (!needle) return paginateText(text, params.cursor, maxBytes, "markdown", pluginId);
  const lines = text.split("\n").filter((line) => line.toLowerCase().includes(needle));
  return { contentType: "markdown", ...paginateLines(lines, params.cursor, maxBytes, pluginId), filterApplied: true };
}

const legacyOfficeExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const model = await loadModel(context);
    if (model.kind === "presentation") {
      return {
        metadata: {
          title: model.metadata.title ?? null,
          author: model.metadata.author ?? null,
          subject: model.metadata.subject ?? null,
          company: model.metadata.company ?? null,
          keywords: model.metadata.keywords ?? null,
          created: model.metadata.created ?? null,
          modified: model.metadata.modified ?? null,
          format: "ppt",
          slideCount: model.slides.length,
          imageCount: model.images.length,
          truncated: Boolean(model.truncated),
          sizeBytes: context.source.size,
        },
        targets: presentationTargets(model),
      };
    }
    const view = buildDocumentView(model);
    return {
      metadata: documentInspectMetadata(view, context),
      targets: documentTargets(view),
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const model = await loadModel(context);
    if (model.kind === "presentation") return readPresentation(model, params, context.file.name);
    return readDocument(buildDocumentView(model), params, context.file.name);
  },
};

export default legacyOfficeExtractor;

import { abortError } from "@anyfile/viewer-protocol";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

const MAX_FORM_FIELDS = 200;
const MAX_ANNOTATIONS = 200;
const MAX_ATTACHMENTS = 50;

/** Annotation subtypes that merely duplicate another annotation (form widgets and popups are reported elsewhere). */
const SKIPPED_ANNOTATION_TYPES = new Set(["Widget", "Popup"]);

export type PdfFormField = {
  readonly name: string;
  readonly type: string;
  readonly value: string;
  /** 1-based page number, when the field is a widget on a page. */
  readonly page?: number;
};

export type PdfAnnotation = {
  readonly page: number;
  readonly type: string;
  readonly author?: string;
  readonly contents?: string;
};

export type PdfAnnotationScanResult = {
  readonly annotations: PdfAnnotation[];
  readonly scannedPages: number;
  /** True when the scan stopped before inspecting every page (page limit or annotation cap reached). */
  readonly partial: boolean;
};

export type PdfAttachment = {
  /** Attachment id used by `doc.getAttachmentContent(id)`. */
  readonly id: string;
  readonly name: string;
  readonly description?: string;
};

interface RawFieldObject {
  readonly type?: string;
  readonly name?: string;
  readonly value?: unknown;
  readonly page?: number;
}

function fieldValueText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map((item) => String(item)).join(", ");
  return String(value);
}

/**
 * AcroForm field values via PDF.js `getFieldObjects()`. Field names are the map keys; a name maps
 * to one widget per page it appears on (or a parent field whose `kidIds` point at its widgets).
 */
export async function readFormFields(doc: PDFDocumentProxy): Promise<PdfFormField[]> {
  const groups = await doc.getFieldObjects().catch(() => null);
  if (!groups) return [];
  const fields: PdfFormField[] = [];
  for (const [name, objects] of Object.entries(groups as Record<string, RawFieldObject[]>)) {
    if (fields.length >= MAX_FORM_FIELDS) break;
    const entries = Array.isArray(objects) ? objects : [];
    const typed = entries.find((entry) => entry.type);
    if (!typed) continue;
    const pageIndex = entries.find((entry) => typeof entry.page === "number")?.page;
    fields.push({
      name,
      type: typed.type ?? "unknown",
      value: fieldValueText(typed.value),
      ...(pageIndex !== undefined ? { page: pageIndex + 1 } : {}),
    });
  }
  return fields;
}

interface RawAnnotation {
  readonly subtype?: string;
  readonly contentsObj?: { readonly str?: string };
  readonly titleObj?: { readonly str?: string };
}

/** Reviewer annotations (markup comments) across pages, skipping form widgets and popups. */
export async function readAnnotations(
  doc: PDFDocumentProxy,
  signal: AbortSignal,
  options?: { readonly maxPages?: number },
): Promise<PdfAnnotationScanResult> {
  const annotations: PdfAnnotation[] = [];
  const pageLimit = options?.maxPages !== undefined ? Math.min(doc.numPages, Math.max(0, options.maxPages)) : doc.numPages;
  let scannedPages = 0;
  let capped = false;
  for (let index = 0; index < pageLimit; index += 1) {
    if (annotations.length >= MAX_ANNOTATIONS) {
      capped = true;
      break;
    }
    if (signal.aborted) throw abortError();
    const page = await doc.getPage(index + 1);
    scannedPages = index + 1;
    try {
      const found = (await page.getAnnotations()) as RawAnnotation[];
      for (const annotation of found) {
        if (!annotation.subtype || SKIPPED_ANNOTATION_TYPES.has(annotation.subtype)) continue;
        if (annotations.length >= MAX_ANNOTATIONS) {
          capped = true;
          break;
        }
        const contents = annotation.contentsObj?.str?.trim();
        const author = annotation.titleObj?.str?.trim();
        annotations.push({
          page: index + 1,
          type: annotation.subtype,
          ...(author ? { author } : {}),
          ...(contents ? { contents } : {}),
        });
      }
    } finally {
      page.cleanup();
    }
  }
  return { annotations, scannedPages, partial: capped || pageLimit < doc.numPages };
}

/** Embedded files from the document catalog (PDF Portfolio / attachments). */
export async function readAttachments(doc: PDFDocumentProxy): Promise<PdfAttachment[]> {
  const attachments = await doc.getAttachments().catch(() => null);
  if (!attachments) return [];
  const list: PdfAttachment[] = [];
  for (const [id, attachment] of attachments) {
    if (list.length >= MAX_ATTACHMENTS) break;
    list.push({
      id,
      name: attachment.filename || attachment.rawFilename || id,
      ...(attachment.description ? { description: attachment.description } : {}),
    });
  }
  return list;
}

export function formFieldsMarkdown(fields: readonly PdfFormField[]): string {
  const lines = ["# Form fields", ""];
  for (const field of fields) {
    const where = field.page !== undefined ? `, page ${field.page}` : "";
    const value = field.value.trim() ? field.value : "(empty)";
    lines.push(`- **${field.name}** (${field.type}${where}): ${value}`);
  }
  return lines.join("\n");
}

export function annotationsMarkdown(annotations: readonly PdfAnnotation[]): string {
  const lines = ["# Annotations"];
  let page = 0;
  for (const annotation of annotations) {
    if (annotation.page !== page) {
      page = annotation.page;
      lines.push("", `## Page ${page}`, "");
    }
    const author = annotation.author ? `${annotation.author}: ` : "";
    const contents = annotation.contents ?? "(no text)";
    lines.push(`- **${annotation.type}** — ${author}${contents}`);
  }
  return lines.join("\n");
}

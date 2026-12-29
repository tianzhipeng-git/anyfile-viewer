import "./dom-matrix-polyfill";
import {
  AgentError,
  HARD_READ_MAX_BYTES,
  abortError,
  createSessionExtractor,
  isViewerAbortError,
  markdownDocumentHeader,
  paginateLines,
  paginateText,
  readBlob,
  readPagedTextDocument,
  type BinarySource,
  type ExtractContext,
  type ExtractedEntryFile,
  type ExtractorSession,
  type InspectPayload,
  type JsonValue,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import {
  getDocument,
  PDFDataRangeTransport,
  VerbosityLevel,
  version,
  type PDFDocumentProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";

import { annotationsMarkdown, formFieldsMarkdown, readAnnotations, readAttachments, readFormFields } from "./pdf-extras";
import { probePdf } from "./probe";

const PLUGIN_ID = "pdfjs-pdf";
/** pdf.js reads the file in ranges, so the cap only bounds parser bookkeeping, not memory per read. */
const MAX_INPUT_BYTES = 2 * 1024 * 1024 * 1024;
/** A valid PDF keeps its `startxref`/`%%EOF` trailer within this many bytes of the end (1024 per spec, generous here). */
const TRAILER_SEARCH_BYTES = 64 * 1024;
/** `task.destroy()` can park on a worker stuck awaiting a range read; never block on it longer than this. */
const DESTROY_TIMEOUT_MS = 1_000;
const MAX_OUTLINE_TITLES = 200;
const MAX_PAGE_SIZES = 20;
const FORM_TARGET = "form";
const ANNOTATIONS_TARGET = "annotations";
const ATTACHMENT_PREFIX = "attachment:";
const INFO_FIELDS = ["Title", "Author", "Subject", "Keywords", "Creator", "Producer", "CreationDate", "ModDate"] as const;

/** pdf.js runs its "worker" on this thread (fake worker) when the worker module is preloaded globally. */
async function ensureMainThreadWorker() {
  const scope = globalThis as { pdfjsWorker?: unknown };
  scope.pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
}

/** CMaps and standard fonts come from the same `/vendor/pdfjs/<version>/` set the Web viewer serves. */
function vendorDataFactory(context: ExtractContext) {
  return class VendorBinaryDataFactory {
    readonly urls: Record<string, string | null>;
    constructor(urls: { cMapUrl?: string | null; standardFontDataUrl?: string | null; wasmUrl?: string | null }) {
      this.urls = { cMapUrl: urls.cMapUrl ?? null, standardFontDataUrl: urls.standardFontDataUrl ?? null, wasmUrl: urls.wasmUrl ?? null };
    }
    async fetch({ kind, filename }: { kind: string; filename: string }) {
      const base = this.urls[kind];
      if (!base) throw new Error(`No vendor directory for ${kind}.`);
      return context.vendor.bytes(`${base}${filename}`);
    }
  };
}

/**
 * A valid PDF always carries a `startxref` trailer near EOF. Absent it, pdf.js would scan backward through the whole
 * file in range reads (hanging `task.destroy()` and blowing the oversized guard). Reject such files with a bounded check.
 */
async function hasPdfTrailer(context: ExtractContext) {
  const { size } = context.source;
  const offset = Math.max(0, size - TRAILER_SEARCH_BYTES);
  const tail = new Uint8Array(await readBlob(context.file.slice(offset, size), context.signal));
  return new TextDecoder("latin1").decode(tail).includes("startxref");
}

/** Feeds pdf.js range requests from `BinarySource` instead of loading the whole file. */
class SourceRangeTransport extends PDFDataRangeTransport {
  constructor(
    private readonly source: BinarySource,
    private readonly sessionSignal: AbortSignal,
    private readonly onError: (error: unknown) => void,
  ) {
    super(source.size, null);
  }
  override requestDataRange(begin: number, end: number) {
    this.source.read(begin, end - begin, this.sessionSignal)
      .then((chunk) => this.onDataRange(begin, chunk))
      .catch(this.onError);
  }
}

function mapError(error: unknown): never {
  if (error instanceof AgentError || isViewerAbortError(error)) throw error;
  if (error instanceof Error && error.name === "PasswordException") {
    throw new AgentError("encrypted-file", "The PDF is password protected.", { pluginId: PLUGIN_ID, cause: error });
  }
  throw new AgentError("invalid-file", "The file is not a readable PDF document.", { pluginId: PLUGIN_ID, cause: error });
}

async function destroyTaskBounded(task: ReturnType<typeof getDocument>): Promise<void> {
  // A worker parked on an unresolved range read never answers `Terminate`; cap the wait so we never hang.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, DESTROY_TIMEOUT_MS); });
  try {
    await Promise.race([task.destroy(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function openPdfSession(context: ExtractContext): Promise<ExtractorSession> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > MAX_INPUT_BYTES) {
    throw new AgentError("resource-limit", "The PDF exceeds the 2 GiB safety limit.", { pluginId: PLUGIN_ID });
  }
  if (await probePdf({ file: context.file, signal: context.signal }) === 0) {
    throw new AgentError("invalid-file", "The file is not a PDF document.", { pluginId: PLUGIN_ID });
  }
  if (!(await hasPdfTrailer(context))) {
    throw new AgentError("invalid-file", "The file is not a readable PDF document.", { pluginId: PLUGIN_ID });
  }
  await ensureMainThreadWorker();

  const sessionAbort = new AbortController();
  let activeReject: ((error: unknown) => void) | undefined;
  const dispatchError = (error: unknown) => activeReject?.(error);

  const vendorBase = `pdfjs/${version}/`;
  const task = getDocument({
    range: new SourceRangeTransport(context.source, sessionAbort.signal, dispatchError),
    disableAutoFetch: true,
    disableStream: true,
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    isEvalSupported: false,
    verbosity: VerbosityLevel.ERRORS,
    cMapUrl: `${vendorBase}cmaps/`,
    standardFontDataUrl: `${vendorBase}standard_fonts/`,
    wasmUrl: `${vendorBase}wasm/`,
    BinaryDataFactory: vendorDataFactory(context),
  } as Parameters<typeof getDocument>[0]);
  // A password prompt cannot be answered here: fail fast instead of waiting forever.
  task.onPassword = () => dispatchError(Object.assign(new Error("Password required."), { name: "PasswordException" }));

  const runCall = async <T>(signal: AbortSignal, fn: () => Promise<T>): Promise<T> => {
    if (signal.aborted) throw abortError();
    let rejectCall!: (error: unknown) => void;
    const failed = new Promise<never>((_, reject) => { rejectCall = reject; });
    failed.catch(() => undefined);
    activeReject = rejectCall;
    const onAbort = () => rejectCall(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      return await Promise.race([fn(), failed]);
    } catch (error) {
      if (signal.aborted) throw abortError();
      return mapError(error);
    } finally {
      if (activeReject === rejectCall) activeReject = undefined;
      signal.removeEventListener("abort", onAbort);
    }
  };

  let doc: PDFDocumentProxy;
  try {
    doc = await runCall(context.signal, () => task.promise);
  } catch (error) {
    sessionAbort.abort();
    await destroyTaskBounded(task);
    throw error;
  }

  let disposed = false;
  const fileName = context.file.name;
  const fileSize = context.source.size;

  return {
    inspect: (signal): Promise<InspectPayload> =>
      runCall(signal, async () => {
        const info = await documentInfo(doc);
        const sizes: string[] = [];
        const pagesWithText: number[] = [];
        for (let index = 0; index < Math.min(doc.numPages, MAX_PAGE_SIZES); index += 1) {
          if (signal.aborted) throw abortError();
          const page = await doc.getPage(index + 1);
          const { width, height } = page.getViewport({ scale: 1 });
          sizes.push(`${Math.round(width)} x ${Math.round(height)} pt`);
          const content = await page.getTextContent();
          if (content.items.some((item) => "str" in item && item.str.trim())) pagesWithText.push(index + 1);
          page.cleanup();
        }
        const outline = await outlineTitles(doc);
        const formFields = await readFormFields(doc);
        const annotationScan = await readAnnotations(doc, signal, { maxPages: MAX_PAGE_SIZES });
        const { annotations } = annotationScan;
        const attachments = await readAttachments(doc);
        const metadata: Record<string, JsonValue> = {
          pageCount: doc.numPages,
          pdfVersion: typeof info.PDFFormatVersion === "string" ? info.PDFFormatVersion : null,
          encrypted: typeof info.EncryptFilterName === "string",
          documentInfo: infoFields(info),
          pageSizes: [...new Set(sizes)],
          // Page sizes, text presence, and inspect-time annotations are sampled from the first pages only.
          sampledPages: sizes.length,
          sampledPagesWithText: pagesWithText.length,
          outline,
          ...(formFields.length ? { formFieldCount: formFields.length, formFields } : {}),
          ...(annotations.length ? { annotationCount: annotations.length, annotations } : {}),
          ...(annotationScan.partial ? { annotationsScannedPages: annotationScan.scannedPages, annotationsPartial: true } : {}),
          ...(attachments.length ? { attachmentCount: attachments.length, attachments } : {}),
          sizeBytes: fileSize,
        };
        const targets: TargetEntry[] = Array.from({ length: doc.numPages }, (_, index) => ({
          id: `page:${index + 1}`,
          title: `Page ${index + 1}`,
          kind: "page",
        }));
        if (formFields.length) targets.push({ id: FORM_TARGET, title: `Form fields (${formFields.length})`, kind: "form" });
        if (annotations.length) {
          const countLabel = annotationScan.partial ? `${annotations.length}+` : `${annotations.length}`;
          targets.push({ id: ANNOTATIONS_TARGET, title: `Annotations (${countLabel})`, kind: "annotations" });
        }
        for (const attachment of attachments) {
          targets.push({ id: `${ATTACHMENT_PREFIX}${attachment.id}`, title: attachment.name, kind: "attachment" });
        }
        return { metadata, targets };
      }),

    read: (params: ReadParams, signal): Promise<ReadResult> =>
      runCall(signal, async () => {
        if (params.target === FORM_TARGET) {
          const fields = await readFormFields(doc);
          if (!fields.length) throw new AgentError("target-not-found", `Target not found: "${params.target}".`, { pluginId: PLUGIN_ID });
          return paginateExtras(formFieldsMarkdown(fields), params);
        }
        if (params.target === ANNOTATIONS_TARGET) {
          const { annotations } = await readAnnotations(doc, signal);
          if (!annotations.length) throw new AgentError("target-not-found", `Target not found: "${params.target}".`, { pluginId: PLUGIN_ID });
          return paginateExtras(annotationsMarkdown(annotations), params);
        }
        const info = await documentInfo(doc);
        const { Title, ...fields } = infoFields(info);
        return readPagedTextDocument({
          pageCount: doc.numPages,
          header: () => markdownDocumentHeader(Title ?? fileName, fields),
          page: (index) => pageMarkdown(doc, index, signal),
        }, params, PLUGIN_ID);
      }),

    openEntry: (params: { readonly entry: string; readonly maxBytes: number }, signal): Promise<ExtractedEntryFile> =>
      runCall(signal, async () => {
        const id = params.entry.startsWith(ATTACHMENT_PREFIX) ? params.entry.slice(ATTACHMENT_PREFIX.length) : params.entry;
        const attachments = await readAttachments(doc);
        const attachment = attachments.find((item) => item.id === id || item.name === id);
        if (!attachment) {
          throw new AgentError("target-not-found", `PDF attachment not found: "${params.entry}".`, { pluginId: PLUGIN_ID });
        }
        const bytes = await doc.getAttachmentContent(attachment.id);
        if (!bytes) {
          throw new AgentError("invalid-file", `PDF attachment has no content: "${attachment.name}".`, { pluginId: PLUGIN_ID });
        }
        if (bytes.byteLength > params.maxBytes) {
          throw new AgentError(
            "resource-limit",
            `PDF attachment "${attachment.name}" exceeds the ${params.maxBytes} byte extraction limit.`,
            { pluginId: PLUGIN_ID },
          );
        }
        return { name: attachment.name, bytes };
      }),

    async dispose(): Promise<void> {
      if (disposed) return;
      disposed = true;
      sessionAbort.abort();
      await destroyTaskBounded(task);
    },
  };
}

interface TextRun { readonly str: string; readonly transform: readonly number[]; readonly height: number; readonly hasEOL?: boolean }

/** Joins text runs into lines: runs on the same baseline (within half a line height) read left to right. */
function textLines(items: readonly TextRun[]) {
  const lines: { y: number; h: number; runs: { x: number; text: string }[] }[] = [];
  for (const item of items) {
    if (!item.str.trim()) continue;
    const x = item.transform[4] ?? 0;
    const y = item.transform[5] ?? 0;
    const h = Math.max(1, item.height || Math.abs(item.transform[3] ?? 0));
    const line = lines.find((candidate) => Math.abs(candidate.y - y) < Math.min(candidate.h, h) / 2);
    if (line) line.runs.push({ x, text: item.str });
    else lines.push({ y, h, runs: [{ x, text: item.str }] });
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map((line) => line.runs.sort((a, b) => a.x - b.x).map((run) => run.text.trim()).join(" "));
}

async function pageMarkdown(doc: PDFDocumentProxy, index: number, signal: AbortSignal) {
  if (signal.aborted) throw abortError();
  const page = await doc.getPage(index + 1);
  try {
    const content = await page.getTextContent();
    const lines = textLines(content.items.filter((item) => "str" in item));
    return [`## Page ${index + 1}`, "", ...(lines.length ? lines : ["(no text on this page)"])].join("\n");
  } finally {
    page.cleanup();
  }
}

async function documentInfo(doc: PDFDocumentProxy) {
  return (await doc.getMetadata()).info as unknown as Record<string, unknown>;
}

function infoFields(info: Record<string, unknown>) {
  const fields: Record<string, string> = {};
  for (const name of INFO_FIELDS) {
    const value = info[name];
    if (typeof value === "string" && value.trim()) fields[name] = value.trim();
  }
  return fields;
}

async function outlineTitles(doc: PDFDocumentProxy) {
  const titles: string[] = [];
  const walk = (nodes: readonly { title?: string; items?: readonly unknown[] }[], depth: number) => {
    for (const node of nodes) {
      if (titles.length >= MAX_OUTLINE_TITLES) return;
      titles.push(`${"  ".repeat(depth)}${node.title ?? ""}`);
      if (node.items?.length) walk(node.items as typeof nodes, depth + 1);
    }
  };
  walk((await doc.getOutline().catch(() => null)) ?? [], 0);
  return titles;
}

/** Pages a markdown extras block (form fields / annotations) by byte offset, honouring `filter`. */
function paginateExtras(text: string, params: ReadParams): ReadResult {
  const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
  const needle = params.filter?.trim().toLowerCase();
  if (!needle) return paginateText(text, params.cursor, maxBytes, "markdown", PLUGIN_ID);
  const lines = text.split("\n").filter((line) => line.toLowerCase().includes(needle));
  return { contentType: "markdown", ...paginateLines(lines, params.cursor, maxBytes, PLUGIN_ID), filterApplied: true };
}

const pdfExtractor: StructuredExtractor = createSessionExtractor(openPdfSession, { openEntry: true });

export default pdfExtractor;

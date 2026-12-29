import {
  AgentError,
  ViewerError,
  abortError,
  createSessionExtractor,
  isViewerAbortError,
  markdownDocumentHeader,
  readPagedTextDocument,
  type ExtractContext,
  type ExtractorSession,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
} from "@anyfile/viewer-protocol";
import { openBookZip, ProtectedBookError, type BookZip } from "@anyfile/viewer-zip/zip-source";
import { markupToMarkdown } from "@anyfile/rendering-publication/text";

import { EPUB_LIMITS, elements, parsePublication, parseXml, type EpubPublication } from "./publication";

const PLUGIN_ID = "epub-reader";

function mapError(error: unknown): never {
  if (error instanceof AgentError || isViewerAbortError(error)) throw error;
  if (error instanceof ProtectedBookError) {
    if (/fixed-layout/i.test(error.message)) {
      throw new AgentError("unsupported-capability", "Fixed-layout EPUB is not supported.", { pluginId: PLUGIN_ID, cause: error });
    }
    throw new AgentError("encrypted-file", "DRM-protected or obfuscated EPUB is not supported.", { pluginId: PLUGIN_ID, cause: error });
  }
  if (error instanceof ViewerError && (error.code === "resource-limit" || error.code === "missing-related-file")) {
    throw new AgentError(error.code, `EPUB: ${error.message}`, { pluginId: PLUGIN_ID, cause: error });
  }
  throw new AgentError("invalid-file", "The file is not a readable EPUB book.", { pluginId: PLUGIN_ID, cause: error });
}

/** Chapter titles from the TOC entry pointing at the start of each spine document. */
function chapterTitles(book: EpubPublication): string[] {
  return book.spine.map((item, index) => {
    const entries = book.toc.filter((entry) => entry.path === item.path);
    return (entries.find((entry) => !entry.fragment) ?? entries[0])?.label || `Chapter ${index + 1}`;
  });
}

async function chapterMarkdown(zip: BookZip, book: EpubPublication, titles: readonly string[], index: number, signal: AbortSignal) {
  if (signal.aborted) throw abortError();
  const doc = parseXml(await zip.read(book.spine[index]!.path, EPUB_LIMITS.chapter, signal));
  const body = elements(doc, "body")[0] ?? doc.documentElement;
  const text = markupToMarkdown(body, { headingOffset: 2 });
  return [`## Chapter ${index + 1}: ${titles[index]}`, "", text || "(no text in this chapter)"].join("\n");
}

const first = (book: EpubPublication, name: string) => book.metadata[name]?.[0];

async function openEpubSession(context: ExtractContext): Promise<ExtractorSession> {
  if (context.signal.aborted) throw abortError();
  let zip: BookZip | undefined;
  let book: EpubPublication;
  try {
    zip = await openBookZip(context.file, context.signal);
    book = await parsePublication(zip, context.signal);
  } catch (error) {
    await zip?.dispose();
    return mapError(error);
  }

  const openedZip = zip;
  const titles = chapterTitles(book);
  const fileName = context.file.name;
  const fileSize = context.source.size;
  let disposed = false;

  return {
    async inspect(signal: AbortSignal): Promise<InspectPayload> {
      if (signal.aborted) throw abortError();
      return {
        metadata: {
          title: book.title.trim(),
          authors: book.metadata.creator ?? [],
          language: first(book, "language") ?? null,
          publisher: first(book, "publisher") ?? null,
          identifiers: book.metadata.identifier ?? [],
          packageMetadata: book.metadata,
          direction: book.direction,
          chapterCount: book.spine.length,
          toc: book.toc.map((entry) => ({ label: entry.label, path: entry.path, ...(entry.fragment ? { fragment: entry.fragment } : {}) })),
          sizeBytes: fileSize,
        },
        targets: titles.map((title, index) => ({ id: `chapter:${index + 1}`, title, kind: "chapter" })),
      };
    },

    async read(params: ReadParams, signal: AbortSignal): Promise<ReadResult> {
      if (signal.aborted) throw abortError();
      try {
        const fields: Record<string, string> = {};
        for (const [label, name] of [["Authors", "creator"], ["Language", "language"], ["Publisher", "publisher"], ["Date", "date"], ["Identifier", "identifier"], ["Description", "description"]] as const) {
          const values = book.metadata[name];
          if (values?.length) fields[label] = values.join("; ");
        }
        fields.Chapters = String(book.spine.length);
        return await readPagedTextDocument({
          pageCount: book.spine.length,
          targetPrefix: "chapter",
          header: () => markdownDocumentHeader(book.title.trim() || fileName, fields),
          page: (index) => chapterMarkdown(openedZip, book, titles, index, signal),
        }, params, PLUGIN_ID);
      } catch (error) {
        return mapError(error);
      }
    },

    async dispose(): Promise<void> {
      if (disposed) return;
      disposed = true;
      await openedZip.dispose();
    },
  };
}

const epubExtractor: StructuredExtractor = createSessionExtractor(openEpubSession);

export default epubExtractor;

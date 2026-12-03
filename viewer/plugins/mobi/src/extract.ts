import {
  AgentError,
  abortError,
  isViewerAbortError,
  markdownDocumentHeader,
  readPagedTextDocument,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
} from "@anyfile/viewer-protocol";
import { elements, parseXml } from "@anyfile/rendering-publication/markup";
import { markupToMarkdown, parseHtmlText } from "@anyfile/rendering-publication/text";

import { LIBMOBI_RUNTIME, MobiDecodeError, MobiDocument } from "./extract-engine";

const PLUGIN_ID = "mobi-reader";
const MAX_PARTS = 2000;
const PACKAGE_LIMIT = 2 * 1024 ** 2;

interface Chapter {
  readonly path: string;
  readonly title: string;
}

interface ParsedBook {
  readonly doc: MobiDocument;
  readonly title: string;
  readonly author: string;
  readonly chapters: Chapter[];
  readonly toc: { label: string; chapter: number }[];
}

function mapError(error: unknown): never {
  if (error instanceof AgentError || isViewerAbortError(error)) throw error;
  if (error instanceof MobiDecodeError) {
    switch (error.code) {
      case "protected":
        throw new AgentError("encrypted-file", "DRM-protected MOBI/Kindle books are not supported.", { pluginId: PLUGIN_ID, cause: error });
      case "resource-limit":
        throw new AgentError("resource-limit", "The MOBI book exceeds decoder limits.", { pluginId: PLUGIN_ID, cause: error });
      case "unsupported-environment":
        throw new AgentError("runtime-unavailable", "The libmobi runtime failed to load.", { pluginId: PLUGIN_ID, cause: error });
      default:
        throw new AgentError("invalid-file", "The file is not a readable MOBI book.", { pluginId: PLUGIN_ID, cause: error });
    }
  }
  throw new AgentError("invalid-file", "The file is not a readable MOBI book.", { pluginId: PLUGIN_ID, cause: error });
}

async function withBook<T>(context: ExtractContext, run: (book: ParsedBook) => Promise<T>): Promise<T> {
  if (context.signal.aborted) throw abortError();
  let doc: MobiDocument | undefined;
  try {
    doc = await MobiDocument.open(
      context.file,
      await context.vendor.url(LIBMOBI_RUNTIME),
      await context.vendor.bytes(LIBMOBI_RUNTIME.replace(/\.js$/, ".wasm")),
      context.signal,
    );
    return await run(await describe(doc, context.signal));
  } catch (error) {
    return mapError(error);
  } finally {
    await doc?.dispose();
  }
}

/** Reading order comes from `partNNN.html` parts; the OPF supplies title/author, the NCX the TOC labels. */
async function describe(doc: MobiDocument, signal: AbortSignal): Promise<ParsedBook> {
  const paths = doc.decoded.entries.map((entry) => entry.filename).filter((name) => /^part\d+\.html$/.test(name));
  if (!paths.length) throw new MobiDecodeError("invalid-file");
  if (paths.length > MAX_PARTS) throw new MobiDecodeError("resource-limit");

  let title = doc.decoded.title.trim();
  let author = "";
  const labels = new Map<string, string>();
  for (const entry of doc.decoded.entries) {
    if (entry.type === "application/oebps-package+xml") {
      const opf = parseXml(await doc.read(entry.filename, PACKAGE_LIMIT, signal));
      author = elements(opf, "creator").map((node) => node.textContent ?? "").join(", ");
      title = elements(opf, "title")[0]?.textContent?.trim() || title;
    } else if (entry.type === "application/x-dtbncx+xml") {
      const ncx = parseXml(await doc.read(entry.filename, PACKAGE_LIMIT, signal));
      for (const point of elements(ncx, "navPoint")) {
        const src = elements(point, "content")[0]?.getAttribute("src") ?? "";
        const path = src.split("#")[0];
        if (path && paths.includes(path) && !labels.has(path)) {
          labels.set(path, elements(point, "text")[0]?.textContent?.trim() || path);
        }
      }
    }
  }

  const chapters = paths.map((path, index) => ({ path, title: labels.get(path) || `Chapter ${index + 1}` }));
  const toc = chapters.map((chapter, index) => ({ label: chapter.title, chapter: index + 1 }));
  return { doc, title, author, chapters, toc };
}

async function chapterMarkdown(book: ParsedBook, index: number, signal: AbortSignal): Promise<string> {
  if (signal.aborted) throw abortError();
  const chapter = book.chapters[index]!;
  const bytes = await book.doc.read(chapter.path, 32 * 1024 ** 2, signal);
  const html = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const text = markupToMarkdown(parseHtmlText(html).body, { headingOffset: 2 });
  return [`## Chapter ${index + 1}: ${chapter.title}`, "", text || "(no text in this chapter)"].join("\n");
}

const mobiExtractor: StructuredExtractor = {
  inspect(context: ExtractContext): Promise<InspectPayload> {
    return withBook(context, async (book) => ({
      metadata: {
        title: book.title || context.file.name,
        authors: book.author ? [book.author] : [],
        chapterCount: book.chapters.length,
        toc: book.toc,
        sizeBytes: context.source.size,
      },
      targets: book.chapters.map((chapter, index) => ({ id: `chapter:${index + 1}`, title: chapter.title, kind: "chapter" })),
    }));
  },

  read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    return withBook(context, async (book) => {
      const fields: Record<string, string> = {};
      if (book.author) fields.Author = book.author;
      fields.Chapters = String(book.chapters.length);
      return readPagedTextDocument({
        pageCount: book.chapters.length,
        targetPrefix: "chapter",
        header: () => markdownDocumentHeader(book.title || context.file.name, fields),
        page: (index) => chapterMarkdown(book, index, context.signal),
      }, params, PLUGIN_ID);
    });
  },
};

export default mobiExtractor;

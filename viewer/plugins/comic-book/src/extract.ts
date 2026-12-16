import { importRuntime } from "@anyfile/runtime-assets";
import { ProtectedBookError, type BookSource } from "@anyfile/archive-metadata-viewer/book-source";
import { openBookZip } from "@anyfile/archive-metadata-viewer/zip-source";
import {
  AgentError,
  HARD_READ_MAX_BYTES,
  ViewerError,
  abortError,
  escapeMarkdownCell,
  isViewerAbortError,
  markdownDocumentHeader,
  paginateLines,
  parsePageTarget,
  parsePositionCursor,
  renderMarkdownTablePage,
  type ExtractedEntryFile,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type RgbaImage,
  type StructuredExtractor,
} from "@anyfile/viewer-protocol";

import { COMIC_ARCHIVE_RUNTIME, COMPRESSED_COMIC_LIMIT, readCompressedArchive, type ArchiveModule } from "./compressed-archive";
import { COMIC_LIMITS, parseComic, type ComicPage } from "./model";
import { decodePageImage } from "./page-image";
import { comicArchiveKind } from "./signature";
import { openComicTar } from "./tar-source";

const PLUGIN_ID = "comic-book-reader";
const PAGE_COLUMNS = ["#", "Image", "Bytes", "Type", "Double page"];
/** Max page targets listed by `inspect`; `page:N` targets work for every page regardless. */
const MAX_PAGE_TARGETS = 200;
const PAGE_TARGET_PREFIX = "page:";
const WORKER_CODES: Record<string, "encrypted-file" | "resource-limit" | "invalid-file"> = {
  protected: "encrypted-file",
  "resource-limit": "resource-limit",
  "invalid-file": "invalid-file",
  "missing-related-file": "invalid-file",
};

interface Comic {
  readonly format: string;
  readonly pages: readonly ComicPage[];
  readonly sizes: readonly number[];
  readonly rtl: boolean;
  readonly info: Readonly<Record<string, string>>;
}

function mapError(error: unknown): never {
  if (error instanceof AgentError || isViewerAbortError(error)) throw error;
  const options = { pluginId: PLUGIN_ID, cause: error };
  if (error instanceof ProtectedBookError || (error instanceof Error && error.message === "protected")) {
    throw new AgentError("encrypted-file", "The comic archive is encrypted.", options);
  }
  const code = error instanceof ViewerError
    ? error.code === "resource-limit" ? "resource-limit" : error.code === "unsupported-environment" ? "runtime-unavailable" : "invalid-file"
    : error instanceof WebAssembly.RuntimeError ? "resource-limit" : error instanceof Error ? WORKER_CODES[error.message] ?? "invalid-file" : "invalid-file";
  const message = code === "resource-limit" ? "The comic archive exceeds safety limits."
    : code === "runtime-unavailable" ? "The comic archive decoder is unavailable." : "The file is not a readable comic archive.";
  throw new AgentError(code, message, options);
}

let archiveRuntime: Promise<ArchiveModule> | undefined;

/** One libarchive WASM instance per worker; `readCompressedArchive` runs synchronously and releases buffers in `finally`. */
function loadArchiveModule(context: ExtractContext): Promise<ArchiveModule> {
  archiveRuntime ??= (async () => {
    const { default: create } = await importRuntime<{ default(options: Record<string, unknown>): Promise<ArchiveModule> }>(
      await context.vendor.url(`${COMIC_ARCHIVE_RUNTIME}comic-archive.js`),
    );
    return create({ wasmBinary: await context.vendor.bytes(`${COMIC_ARCHIVE_RUNTIME}comic-archive.wasm`), print: () => {}, printErr: () => {} });
  })().catch((error: unknown) => {
    archiveRuntime = undefined;
    throw new AgentError("runtime-unavailable", "The comic archive decoder (libarchive WASM) is not available locally.", { pluginId: PLUGIN_ID, cause: error });
  });
  return archiveRuntime;
}

/** CBR/CB7 through the same libarchive WASM build the browser Worker loads, listing entries without decompressing page images. */
async function openCompressed(context: ExtractContext): Promise<BookSource> {
  if (context.source.size > COMPRESSED_COMIC_LIMIT) throw new ViewerError("resource-limit", "Compressed comic size limit.");
  const bytes = await context.source.read(0, context.source.size, context.signal);
  if (context.signal.aborted) throw abortError();
  if (!comicArchiveKind(bytes)) throw new ViewerError("invalid-file", "Not a RAR or 7z archive.");
  const mod = await loadArchiveModule(context);
  if (context.signal.aborted) throw abortError();
  const { entries, stored } = readCompressedArchive(bytes, mod, { metadataOnly: true });
  return {
    entries: new Map(entries.map((entry) => [entry.filename, entry])),
    async read(path, limit) {
      const data = stored.get(path);
      if (!data) throw new ViewerError("missing-related-file", "Missing comic resource.");
      if (data.byteLength > limit) throw new ViewerError("resource-limit", "Comic resource limit.");
      return data;
    },
    async dispose() { stored.clear(); },
  };
}

async function openArchive(context: ExtractContext): Promise<{ readonly format: string; readonly source: BookSource }> {
  const { file, source, signal } = context;
  if (/\.cbt$/i.test(source.name)) return { format: "CBT (TAR)", source: await openComicTar(file, signal) };
  const kind = comicArchiveKind(await source.read(0, 8, signal));
  if (kind) return { format: kind === 7 ? "CB7 (7z)" : `CBR (RAR ${kind})`, source: await openCompressed(context) };
  return { format: "CBZ (ZIP)", source: await openBookZip(file, signal) };
}

async function withComic<T>(
  context: ExtractContext,
  run: (comic: Comic, source: BookSource) => Promise<T>,
): Promise<T> {
  if (context.signal.aborted) throw abortError();
  let source: BookSource | undefined;
  try {
    const opened = await openArchive(context);
    source = opened.source;
    const { pages, rtl, info } = await parseComic(source, context.signal);
    const sizes = pages.map((page) => source!.entries.get(page.path)?.uncompressedSize ?? 0);
    return await run({ format: opened.format, pages, sizes, rtl, info }, source);
  } catch (error) {
    return mapError(error);
  } finally {
    await source?.dispose();
  }
}

const loadComic = (context: ExtractContext): Promise<Comic> => withComic(context, async (comic) => comic);

/** Zero-based page index from a `page:<n>` target, or the first page when omitted. */
function pageIndex(comic: Comic, target: string | undefined): number {
  return target === undefined ? 0 : parsePageTarget(target, comic.pages.length, PLUGIN_ID);
}

function pageLines(comic: Comic, index: number): string[] {
  const page = comic.pages[index]!;
  return [
    `# Page ${index + 1} / ${comic.pages.length}`,
    "",
    `- **Image**: ${page.path}`,
    `- **Bytes**: ${comic.sizes[index]}`,
    `- **Type**: ${page.type || "unknown"}`,
    `- **Double page**: ${page.double ? "yes" : "no"}`,
  ];
}

function infoLines(comic: Comic, fileName: string): string[] {
  const { Title, Series, Number: issue } = comic.info;
  const title = Title || [Series, issue && `#${issue}`].filter(Boolean).join(" ") || fileName;
  return markdownDocumentHeader(title, {
    Format: comic.format,
    Pages: String(comic.pages.length),
    "Reading direction": comic.rtl ? "right-to-left" : "left-to-right",
    ...comic.info,
  }).split("\n");
}

const pageRow = (comic: Comic, index: number) => {
  const page = comic.pages[index]!;
  return [index + 1, page.path, comic.sizes[index]!, page.type, page.double ? "yes" : ""];
};

function matches(row: readonly unknown[], needle: string | undefined) {
  return !needle || row.some((cell) => String(cell).toLowerCase().includes(needle));
}

function readPages(comic: Comic, params: ReadParams, maxBytes: number, needle: string | undefined): ReadResult {
  const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
  if (start > comic.pages.length) throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
  function* rows() {
    for (let index = start; index < comic.pages.length; index += 1) {
      const row = pageRow(comic, index);
      yield matches(row, needle) ? row : null;
    }
  }
  const page = renderMarkdownTablePage({ columns: PAGE_COLUMNS, rows: rows(), start, maxBytes, cursorPrefix: "row:" });
  return needle ? { ...page, filterApplied: true } : page;
}

const comicBookExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const comic = await loadComic(context);
    const imageTypes: Record<string, number> = {};
    for (const page of comic.pages) {
      const extension = page.path.split(".").pop()!.toLowerCase().replace("jpeg", "jpg");
      imageTypes[extension] = (imageTypes[extension] ?? 0) + 1;
    }
    const { Summary, ...info } = comic.info;
    return {
      metadata: {
        format: comic.format,
        sizeBytes: context.source.size,
        pageCount: comic.pages.length,
        imageBytes: comic.sizes.reduce((sum, size) => sum + size, 0),
        imageTypes,
        readingDirection: comic.rtl ? "right-to-left" : "left-to-right",
        hasComicInfo: Object.keys(comic.info).length > 0,
        comicInfo: { ...info, ...(Summary ? { Summary: Summary.length > 1000 ? `${Summary.slice(0, 1000)}…` : Summary } : {}) },
      },
      targets: [
        { id: "info", title: "Comic metadata (ComicInfo.xml)", kind: "metadata", size: Object.keys(comic.info).length },
        { id: "pages", title: "Page list", kind: "table", size: comic.pages.length },
        ...comic.pages.slice(0, MAX_PAGE_TARGETS).map((page, index) => ({
          id: `${PAGE_TARGET_PREFIX}${index + 1}`,
          title: page.path,
          kind: "page",
          size: comic.sizes[index]!,
        })),
      ],
      ...(comic.pages.length > MAX_PAGE_TARGETS ? { targetsTruncated: true } : {}),
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    if (context.signal.aborted) throw abortError();
    if (
      params.target !== undefined &&
      params.target !== "info" &&
      params.target !== "pages" &&
      !params.target.startsWith(PAGE_TARGET_PREFIX)
    ) {
      throw new AgentError("target-not-found", `Comic target not found: "${params.target}".`, { pluginId: PLUGIN_ID });
    }
    const comic = await loadComic(context);
    const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
    const needle = params.filter?.trim().toLowerCase() || undefined;
    if (params.target === "pages") return readPages(comic, params, maxBytes, needle);
    if (params.target?.startsWith(PAGE_TARGET_PREFIX)) {
      const index = pageIndex(comic, params.target);
      let lines = pageLines(comic, index);
      if (needle) lines = lines.filter((line) => line.toLowerCase().includes(needle));
      return { contentType: "markdown", ...paginateLines(lines, params.cursor, maxBytes, PLUGIN_ID), ...(needle ? { filterApplied: true } : {}) };
    }
    let lines = infoLines(comic, context.file.name);
    if (params.target === undefined) {
      lines.push("", "## Pages", "", `| ${PAGE_COLUMNS.join(" | ")} |`, `| ${PAGE_COLUMNS.map(() => "---").join(" | ")} |`);
      for (let index = 0; index < comic.pages.length; index += 1) lines.push(`| ${pageRow(comic, index).map(escapeMarkdownCell).join(" | ")} |`);
    }
    if (needle) lines = lines.filter((line) => line.toLowerCase().includes(needle));
    return { contentType: "markdown", ...paginateLines(lines, params.cursor, maxBytes, PLUGIN_ID), ...(needle ? { filterApplied: true } : {}) };
  },

  async renderImage(
    context: ExtractContext,
    params: { readonly target?: string; readonly maxDimension: number },
  ): Promise<RgbaImage> {
    if (!Number.isFinite(params.maxDimension) || params.maxDimension < 1) {
      throw new AgentError("invalid-argument", `maxDimension must be a positive number, received ${params.maxDimension}.`, { pluginId: PLUGIN_ID });
    }
    return withComic(context, async (comic, source) => {
      const index = pageIndex(comic, params.target);
      const bytes = await source.read(comic.pages[index]!.path, COMIC_LIMITS.pageBytes, context.signal);
      return decodePageImage(bytes, params.maxDimension, context.signal);
    });
  },

  async openEntry(
    context: ExtractContext,
    params: { readonly entry: string; readonly maxBytes: number },
  ): Promise<ExtractedEntryFile> {
    const entry = params.entry.trim();
    if (!entry) throw new AgentError("invalid-argument", "Entry id must not be empty.", { pluginId: PLUGIN_ID });
    return withComic(context, async (comic, source) => {
      const index = entry.startsWith(PAGE_TARGET_PREFIX)
        ? pageIndex(comic, entry)
        : comic.pages.findIndex((page) => page.path === entry);
      if (index < 0) {
        throw new AgentError("target-not-found", `Comic page not found: "${entry}".`, { pluginId: PLUGIN_ID });
      }
      const page = comic.pages[index]!;
      const limit = Math.min(params.maxBytes, COMIC_LIMITS.pageBytes);
      const bytes = await source.read(page.path, limit, context.signal);
      return { name: page.path.split("/").pop() || "page", bytes };
    });
  },
};

export default comicBookExtractor;

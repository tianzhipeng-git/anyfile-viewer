import { importRuntime } from "@anyfile/runtime-assets";
import {
  AgentError,
  abortError,
  createSessionExtractor,
  isViewerAbortError,
  paginateLines,
  parsePageTarget,
  type ExtractContext,
  type ExtractorSession,
  type InspectPayload,
  type ReadResult,
  type StructuredExtractor,
} from "@anyfile/viewer-protocol";
import { EngineError, openPublication, readPageSvg, type PublisherModule } from "./engine";
import { SvgPageError, formatPageInches, parseSvgPage, type ParsedSvgPage } from "./svg-page";
import { INPUT_LIMIT, RUNTIME_BASE } from "./types";

const PLUGIN_ID = "microsoft-publisher";
/** Vendor path of the same libmspub build the Web viewer loads from `/vendor/`. */
const VENDOR_DIR = RUNTIME_BASE.replace(/^\/vendor\//, "");

let runtime: Promise<PublisherModule> | undefined;

/** One libmspub instance per worker; it holds only the publication last opened, so every call re-opens. */
function loadRuntime(context: ExtractContext): Promise<PublisherModule> {
  runtime ??= (async () => {
    const { default: create } = await importRuntime<{
      default(options: Record<string, unknown>): Promise<PublisherModule>;
    }>(await context.vendor.url(`${VENDOR_DIR}mspub.mjs`));
    const mspub = await create({
      wasmBinary: await context.vendor.bytes(`${VENDOR_DIR}mspub.wasm`),
      print: () => {},
      printErr: () => {},
    });
    mspub.setIcuData(await context.vendor.bytes(`${VENDOR_DIR}converters.dat`));
    return mspub;
  })().catch((error: unknown) => {
    runtime = undefined;
    throw new AgentError(
      "runtime-unavailable",
      `libmspub runtime failed to load: ${error instanceof Error ? error.message : String(error)}`,
      { pluginId: PLUGIN_ID, cause: error },
    );
  });
  return runtime;
}

async function openPages(context: ExtractContext, target?: string) {
  if (context.signal.aborted) throw abortError();
  const { source } = context;
  if (source.size === 0) {
    throw new AgentError("invalid-file", "The Publisher file is empty.", { pluginId: PLUGIN_ID });
  }
  if (source.size > INPUT_LIMIT) {
    throw new AgentError("resource-limit", "The publication exceeds the Publisher size limit.", { pluginId: PLUGIN_ID });
  }
  const mspub = await loadRuntime(context);
  const bytes = await source.read(0, source.size, context.signal);
  if (context.signal.aborted) throw abortError();
  try {
    const opened = openPublication(mspub, bytes);
    const only = target === undefined ? undefined : parsePageTarget(target, opened.pages, PLUGIN_ID);
    const indexes = only === undefined ? Array.from({ length: opened.pages }, (_, index) => index) : [only];
    const pages: Array<ParsedSvgPage & { readonly index: number }> = indexes.map((index) => {
      if (context.signal.aborted) throw abortError();
      return { index, ...parseSvgPage(readPageSvg(mspub, index)) };
    });
    return { count: opened.pages, metadata: opened.metadata, pages };
  } catch (error) {
    if (error instanceof AgentError || isViewerAbortError(error)) throw error;
    const limit =
      (error instanceof EngineError || error instanceof SvgPageError) && error.code === "resource-limit";
    throw new AgentError(
      limit ? "resource-limit" : "invalid-file",
      limit
        ? "The publication exceeds the Publisher page or output limits."
        : "This is not a valid or supported Microsoft Publisher (.pub) document.",
      { pluginId: PLUGIN_ID, cause: error },
    );
  }
}

async function openPublisherSession(context: ExtractContext): Promise<ExtractorSession> {
  const { count, metadata, pages } = await openPages(context);
  return {
    async inspect(signal: AbortSignal): Promise<InspectPayload> {
      if (signal.aborted) throw abortError();
      return {
        metadata: {
          format: "pub",
          pages: count,
          pageSizes: [...new Set(pages.map(formatPageInches))],
          groups: pages.reduce((sum, page) => sum + page.groups, 0),
          drawingElements: pages.reduce((sum, page) => sum + page.elements, 0),
          textBlocks: pages.reduce((sum, page) => sum + page.texts.length, 0),
          ...(Object.keys(metadata).length > 0 ? { documentProperties: metadata } : {}),
        },
        targets: pages.map((page) => ({
          id: `page:${page.index + 1}`,
          title: `Page ${page.index + 1} (${formatPageInches(page)})`,
          kind: "page",
          size: page.texts.length,
        })),
      };
    },

    async read(params, signal: AbortSignal): Promise<ReadResult> {
      if (signal.aborted) throw abortError();
      const only = params.target === undefined ? undefined : parsePageTarget(params.target, count, PLUGIN_ID);
      const selected = only === undefined ? pages : [pages[only]!];
      const needle = params.filter?.trim().toLowerCase();
      const lines = selected.flatMap((page) => {
        const texts = needle ? page.texts.filter((text) => text.toLowerCase().includes(needle)) : page.texts;
        return [
          ...(page.index > 0 && selected.length > 1 ? [""] : []),
          `## Page ${page.index + 1}`,
          `${formatPageInches(page)} · ${page.groups} groups · ${page.elements} drawing elements · ${page.texts.length} text blocks`,
          "",
          ...(texts.length ? texts.map((text) => `- ${text}`) : [needle ? "(no matching text)" : "(no text)"]),
        ];
      });
      const result = paginateLines(lines, params.cursor, params.maxBytes, PLUGIN_ID);
      return { ...result, contentType: "markdown", ...(needle ? { filterApplied: true } : {}) };
    },

    dispose() {},
  };
}

const publisherExtractor: StructuredExtractor = createSessionExtractor(openPublisherSession);

export default publisherExtractor;

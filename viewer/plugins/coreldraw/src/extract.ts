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
import { SvgPageError, formatPageInches, parseSvgPage, type ParsedSvgPage } from "@anyfile/viewer-rendering/svg-page";
import { EngineError, openDrawing, readPageSvg, type CorelDrawModule } from "./engine";
import { INPUT_LIMIT, MAX_SVG_LENGTH, RUNTIME_BASE } from "./types";

const PLUGIN_ID = "coreldraw";
/** Vendor path of the same libcdr build the Web viewer loads from `/vendor/`. */
const VENDOR_DIR = RUNTIME_BASE.replace(/^\/vendor\//, "");

let runtime: Promise<CorelDrawModule> | undefined;

/** One libcdr instance per worker; it holds only the drawing last opened, so every call re-opens. */
function loadRuntime(context: ExtractContext): Promise<CorelDrawModule> {
  runtime ??= (async () => {
    const { default: create } = await importRuntime<{
      default(options: Record<string, unknown>): Promise<CorelDrawModule>;
    }>(await context.vendor.url(`${VENDOR_DIR}cdr.mjs`));
    const cdr = await create({
      wasmBinary: await context.vendor.bytes(`${VENDOR_DIR}cdr.wasm`),
      print: () => {},
      printErr: () => {},
    });
    cdr.setIcuData(await context.vendor.bytes(`${VENDOR_DIR}converters.dat`));
    return cdr;
  })().catch((error: unknown) => {
    runtime = undefined;
    throw new AgentError(
      "runtime-unavailable",
      `libcdr runtime failed to load: ${error instanceof Error ? error.message : String(error)}`,
      { pluginId: PLUGIN_ID, cause: error },
    );
  });
  return runtime;
}

async function openPages(context: ExtractContext, target?: string) {
  if (context.signal.aborted) throw abortError();
  const { source } = context;
  if (source.size === 0) {
    throw new AgentError("invalid-file", "The CorelDRAW file is empty.", { pluginId: PLUGIN_ID });
  }
  if (source.size > INPUT_LIMIT) {
    throw new AgentError("resource-limit", "The drawing exceeds the CorelDRAW size limit.", { pluginId: PLUGIN_ID });
  }
  const cdr = await loadRuntime(context);
  const bytes = await source.read(0, source.size, context.signal);
  if (context.signal.aborted) throw abortError();
  try {
    const opened = openDrawing(cdr, bytes);
    const only = target === undefined ? undefined : parsePageTarget(target, opened.pages, PLUGIN_ID);
    const indexes = only === undefined ? Array.from({ length: opened.pages }, (_, index) => index) : [only];
    const pages: Array<ParsedSvgPage & { readonly index: number }> = indexes.map((index) => {
      if (context.signal.aborted) throw abortError();
      return { index, ...parseSvgPage(readPageSvg(cdr, index), MAX_SVG_LENGTH) };
    });
    return { count: opened.pages, format: opened.format, metadata: opened.metadata, pages };
  } catch (error) {
    if (error instanceof AgentError || isViewerAbortError(error)) throw error;
    const limit =
      (error instanceof EngineError || error instanceof SvgPageError) && error.code === "resource-limit";
    throw new AgentError(
      limit ? "resource-limit" : "invalid-file",
      limit
        ? "The drawing exceeds the CorelDRAW page or output limits."
        : "This is not a valid or supported CorelDRAW (.cdr / .cmx) drawing.",
      { pluginId: PLUGIN_ID, cause: error },
    );
  }
}

async function openCorelDrawSession(context: ExtractContext): Promise<ExtractorSession> {
  const { count, format, metadata, pages } = await openPages(context);
  return {
    async inspect(signal: AbortSignal): Promise<InspectPayload> {
      if (signal.aborted) throw abortError();
      return {
        metadata: {
          format,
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

const coreldrawExtractor: StructuredExtractor = createSessionExtractor(openCorelDrawSession);

export default coreldrawExtractor;

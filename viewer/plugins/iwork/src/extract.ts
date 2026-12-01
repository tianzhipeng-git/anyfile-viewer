import {
  AgentError,
  HARD_READ_MAX_BYTES,
  abortError,
  isViewerAbortError,
  paginateLines,
  paginateText,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import { IwaFormatError, IwaLimitError } from "./iwa";
import { detectIworkLayout, iworkAppFromName, previewPath, type IworkLayout } from "./layout";
import { buildIworkModel } from "./load";
import type { IworkApp, IworkModel, IworkSection } from "./model";
import { IworkPackage, PackageEncryptedError, PackageLimitError } from "./package";

const PLUGIN_ID = "iwork";
const TITLE_CHARS = 80;

interface TextSection {
  readonly target: TargetEntry;
  readonly markdown: string;
}

function mapError(error: unknown): never {
  if (error instanceof AgentError || isViewerAbortError(error)) throw error;
  if (error instanceof PackageEncryptedError) {
    throw new AgentError("encrypted-file", "Password-protected iWork documents are not supported.", { pluginId: PLUGIN_ID, cause: error });
  }
  if (error instanceof PackageLimitError || error instanceof IwaLimitError) {
    throw new AgentError("resource-limit", "The iWork document exceeds safety limits.", { pluginId: PLUGIN_ID, cause: error });
  }
  throw new AgentError("invalid-file", "The file is not a readable Pages or Keynote document.", { pluginId: PLUGIN_ID, cause: error });
}

async function isZipHeader(context: ExtractContext): Promise<boolean> {
  const head = await context.source.read(0, 4, context.signal);
  return head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
}

async function resolveModel(
  pkg: IworkPackage,
  namedApp: IworkApp | undefined,
  signal: AbortSignal,
): Promise<{ readonly model: IworkModel; readonly layout: Exclude<IworkLayout, { kind: "encrypted" }> }> {
  if (namedApp) {
    const layout = detectIworkLayout(pkg.names, namedApp);
    if (!layout) throw new AgentError("invalid-file", "The file is not a readable Pages or Keynote document.", { pluginId: PLUGIN_ID });
    if (layout.kind === "encrypted") throw new PackageEncryptedError("Password-protected package.");
    return { model: await buildIworkModel(pkg, layout, namedApp, signal), layout };
  }
  const pagesLayout = detectIworkLayout(pkg.names, "pages");
  const keynoteLayout = detectIworkLayout(pkg.names, "keynote");
  if (pagesLayout?.kind === "encrypted" || keynoteLayout?.kind === "encrypted") {
    throw new PackageEncryptedError("Password-protected package.");
  }
  if (pagesLayout?.kind === "xml") {
    return { model: await buildIworkModel(pkg, pagesLayout, "pages", signal), layout: pagesLayout };
  }
  if (keynoteLayout?.kind === "xml") {
    return { model: await buildIworkModel(pkg, keynoteLayout, "keynote", signal), layout: keynoteLayout };
  }
  const layout = pagesLayout ?? keynoteLayout;
  if (!layout) throw new AgentError("invalid-file", "The file is not a readable Pages or Keynote document.", { pluginId: PLUGIN_ID });
  try {
    return { model: await buildIworkModel(pkg, layout, "pages", signal), layout };
  } catch (error) {
    if (!(error instanceof IwaFormatError)) throw error;
    const iwaLayout: Exclude<IworkLayout, { kind: "encrypted" }> = { kind: "iwa", prefix: layout.prefix };
    return { model: await buildIworkModel(pkg, iwaLayout, "keynote", signal), layout: iwaLayout };
  }
}

async function loadModel(context: ExtractContext) {
  if (context.signal.aborted) throw abortError();
  if (!(await isZipHeader(context))) {
    throw new AgentError("invalid-file", "The file is not a readable Pages or Keynote document.", { pluginId: PLUGIN_ID });
  }
  const namedApp = iworkAppFromName(context.file.name);
  let pkg: IworkPackage | undefined;
  try {
    pkg = await IworkPackage.open(context.file, context.signal);
    const { model, layout } = await resolveModel(pkg, namedApp, context.signal);
    return { model, hasPreview: previewPath(pkg.names, layout.prefix) !== undefined };
  } catch (error) {
    return mapError(error);
  } finally {
    await pkg?.close();
  }
}

function sectionMarkdown(title: string, section: IworkSection) {
  const parts = [`## ${title}`, ...section.paragraphs];
  if (section.notes.length) parts.push("### Presenter notes", ...section.notes);
  return parts.join("\n\n");
}

function textSections(model: IworkModel): TextSection[] {
  let slide = 0;
  return model.sections.map((section) => {
    if (section.role === "slide") {
      slide += 1;
      const heading = section.paragraphs[0]?.replace(/\s+/g, " ").slice(0, TITLE_CHARS);
      const title = heading ? `Slide ${slide}: ${heading}` : `Slide ${slide}`;
      return {
        target: { id: `slide:${slide}`, title, kind: "slide", size: section.paragraphs.length + section.notes.length },
        markdown: sectionMarkdown(`Slide ${slide}`, section),
      };
    }
    const title = section.role === "body" ? "Document text" : "Text boxes";
    return {
      target: { id: section.role, title, kind: "section", size: section.paragraphs.length },
      markdown: sectionMarkdown(title, section),
    };
  });
}

/** Byte-offset paging, or matching lines only when a keyword filter is given. */
function pageText(text: string, params: ReadParams): ReadResult {
  const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
  const needle = params.filter?.trim().toLowerCase();
  if (!needle) return paginateText(text, params.cursor, maxBytes, "markdown", PLUGIN_ID);
  const lines = text.split("\n").filter((line) => line.toLowerCase().includes(needle));
  const page = paginateLines(lines, params.cursor, maxBytes, PLUGIN_ID);
  return { contentType: "markdown", ...page, filterApplied: true };
}

const iworkExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const { model, hasPreview } = await loadModel(context);
    const sections = textSections(model);
    return {
      metadata: {
        app: model.app,
        generation: model.generation === "iwa" ? "iWork 2013+" : "iWork '09",
        ...(model.app === "keynote" ? { slideCount: sections.length } : {}),
        paragraphCount: model.sections.reduce((sum, section) => sum + section.paragraphs.length, 0),
        noteCount: model.sections.reduce((sum, section) => sum + section.notes.length, 0),
        hasSavedPreview: hasPreview,
        sizeBytes: context.source.size,
      },
      targets: sections.map((section) => section.target),
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const { model } = await loadModel(context);
    const sections = textSections(model);
    let selected = sections;
    if (params.target !== undefined) {
      selected = sections.filter((section) => section.target.id === params.target);
      if (!selected.length) throw new AgentError("target-not-found", `iWork target not found: "${params.target}".`, { pluginId: PLUGIN_ID });
    }
    const text = selected.map((section) => section.markdown).join("\n\n") || "(no text found)";
    return pageText(text, params);
  },
};

export default iworkExtractor;

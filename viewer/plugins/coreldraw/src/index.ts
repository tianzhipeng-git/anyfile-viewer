import {
  ViewerError,
  abortError,
  isViewerAbortError,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
} from "@anyfile/viewer-protocol";
import { SvgPageError, parseSvgPage } from "@anyfile/viewer-rendering/svg-page";
import { createSvgPagedView } from "@anyfile/viewer-rendering/svg-paged";
import { EngineError } from "./engine";
import { coreldrawManifest } from "./manifest";
import { coreldrawCopy } from "./messages";
import { probeCorelDraw } from "./probe";
import { INPUT_LIMIT, MAX_RENDER_PIXELS, MAX_SVG_LENGTH } from "./types";
import { CorelDrawWorkerClient } from "./worker-client";

async function openCorelDraw(context: OpenViewerContext): Promise<ViewerController> {
  const { file, signal, container, reportProgress } = context;
  const copy = coreldrawCopy(context.locale);
  const lifetime = new AbortController();
  let client: CorelDrawWorkerClient | undefined;
  let view: ReturnType<typeof createSvgPagedView> | undefined;
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    lifetime.abort();
    signal.removeEventListener("abort", dispose);
    view?.dispose();
    client?.dispose();
  };

  try {
    if (signal.aborted) throw abortError();
    if (!file.size) throw new ViewerError("invalid-file", copy.invalid);
    if (file.size > INPUT_LIMIT) throw new ViewerError("resource-limit", copy.limit);
    if (typeof Worker === "undefined" || typeof WebAssembly === "undefined") {
      throw new ViewerError("unsupported-environment", copy.unsupported);
    }
    reportProgress({ stage: "reading", message: copy.reading });
    if (!(await probeCorelDraw({ file, signal }))) {
      throw new ViewerError("invalid-file", copy.invalid);
    }
    if (signal.aborted) throw abortError();

    client = new CorelDrawWorkerClient(lifetime.signal, copy);
    signal.addEventListener("abort", dispose, { once: true });
    reportProgress({ stage: "engine", message: copy.engine });
    await client.initialize();
    if (lifetime.signal.aborted) throw abortError();

    reportProgress({ stage: "rendering", message: copy.rendering });
    const opened = await client.open(file);
    if (lifetime.signal.aborted) throw abortError();
    const firstSvg = await client.page(0);
    if (lifetime.signal.aborted) throw abortError();
    const firstParsed = parseSvgPage(firstSvg, MAX_SVG_LENGTH);

    const activeClient = client;
    view = createSvgPagedView({
      pluginId: coreldrawManifest.id,
      className: "anyfile-coreldraw-viewer",
      fileName: file.name,
      locale: context.locale,
      pageCount: opened.pages,
      firstPage: { svg: firstSvg, parsed: firstParsed },
      loadPageSvg: (index) => activeClient.page(index),
      maxSvgLength: MAX_SVG_LENGTH,
      maxRenderPixels: MAX_RENDER_PIXELS,
      copy,
      signal: lifetime.signal,
    });
    container.append(view.root);
    reportProgress({ stage: "ready", message: copy.ready });
    context.reportPreview?.({ outcome: "success", kind: "static" });
    return { dispose, captureImage: view.captureImage };
  } catch (error) {
    dispose();
    if (signal.aborted || isViewerAbortError(error)) throw abortError();
    if (error instanceof ViewerError) throw error;
    if (error instanceof EngineError || error instanceof SvgPageError) {
      throw new ViewerError(error.code, error.code === "resource-limit" ? copy.limit : copy.invalid, { cause: error });
    }
    throw new ViewerError("open-failed", copy.invalid, { cause: error });
  }
}

export const coreldrawViewer: FileViewerPlugin = {
  manifest: coreldrawManifest,
  open: openCorelDraw,
};

import {
  ViewerError,
  abortError,
  isViewerAbortError,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
} from "@anyfile/viewer-protocol";
import { EngineError } from "./engine";
import { publisherManifest } from "./manifest";
import { publisherCopy } from "./messages";
import { probePublisher } from "./probe";
import { SvgPageError, parseSvgPage } from "./svg-page";
import { INPUT_LIMIT } from "./types";
import { createPublisherView } from "./view";
import { PublisherWorkerClient } from "./worker-client";

async function openPublisher(context: OpenViewerContext): Promise<ViewerController> {
  const { file, signal, container, reportProgress } = context;
  const copy = publisherCopy(context.locale);
  const lifetime = new AbortController();
  let client: PublisherWorkerClient | undefined;
  let view: ReturnType<typeof createPublisherView> | undefined;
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
    if (!(await probePublisher({ file, signal }))) {
      throw new ViewerError("invalid-file", copy.invalid);
    }
    if (signal.aborted) throw abortError();

    client = new PublisherWorkerClient(lifetime.signal, copy);
    signal.addEventListener("abort", dispose, { once: true });
    reportProgress({ stage: "engine", message: copy.engine });
    await client.initialize();
    if (lifetime.signal.aborted) throw abortError();

    reportProgress({ stage: "rendering", message: copy.rendering });
    const opened = await client.open(file);
    if (lifetime.signal.aborted) throw abortError();
    const firstSvg = await client.page(0);
    if (lifetime.signal.aborted) throw abortError();
    const firstParsed = parseSvgPage(firstSvg);

    view = createPublisherView(
      file.name,
      context.locale,
      opened.pages,
      { svg: firstSvg, parsed: firstParsed },
      client,
      copy,
      lifetime.signal,
    );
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

export const publisherViewer: FileViewerPlugin = {
  manifest: publisherManifest,
  open: openPublisher,
};

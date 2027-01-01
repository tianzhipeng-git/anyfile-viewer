import { ViewerError, isViewerAbortError, selectMessages, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { ProtectedBookError } from "@anyfile/viewer-zip/book-source";
import { createBookWorker } from "@anyfile/viewer-zip/book-worker";
import { createPublicationViewport, publicationCopy } from "@anyfile/rendering-publication";
import { mobiManifest } from "./manifest";
import { inspectMobi } from "./probe";
import { mobiPublication, type MobiResult } from "./publication";
export const mobiViewer: FileViewerPlugin = {
  manifest: mobiManifest,
  async open(context) {
    const root = document.createElement("div"), copy = publicationCopy(context.locale);
    root.className = "anyfile-mobi-reader";
    const lifetime = new AbortController();
    let worker: ReturnType<typeof createBookWorker> | undefined;
    let viewport: ReturnType<typeof createPublicationViewport> | undefined;
    let disposed = false;
    const dispose = () => {
      if (disposed) return; disposed = true;
      lifetime.abort(); context.signal.removeEventListener("abort", dispose);
      viewport?.dispose(); worker?.dispose(); root.remove();
    };
    try {
      context.signal.throwIfAborted();
      context.signal.addEventListener("abort", dispose, { once: true });
      const info = await inspectMobi(context.file, lifetime.signal, true);
      if (!info) throw new ViewerError("invalid-file", copy.invalid);
      if (info.protected) throw new ProtectedBookError();
      if (typeof Worker === "undefined" || typeof WebAssembly === "undefined" || typeof ResizeObserver === "undefined") throw new ViewerError("unsupported-environment", copy.environment);
      context.reportProgress({ stage: "parsing", message: copy.loading });
      worker = createBookWorker(new Worker(new URL("./decoder.worker.ts", import.meta.url), { type: "module" }), lifetime.signal);
      const result = await worker.request<MobiResult>({ type: "open", file: context.file, runtime: new URL("/vendor/libmobi/0.12-anyfile.2/mobi.js", location.origin).href });
      const source = {
        entries: new Map(result.entries.map(entry => [entry.filename, entry])),
        read(path: string, limit: number, signal = lifetime.signal) { return worker!.request<Uint8Array>({ type: "read", path, limit }, signal); },
        async dispose() { worker?.dispose(); },
      };
      const book = await mobiPublication(source, result, lifetime.signal);
      let previewReported = false;
      const initialPath = book.spine[0]?.path;
      const reportInitialPreview = () => {
        if (previewReported || disposed || lifetime.signal.aborted) return;
        previewReported = true;
        context.reportPreview?.({ outcome: "success", kind: "static" });
      };
      lifetime.signal.throwIfAborted(); context.container.append(root);
      viewport = createPublicationViewport(
        root,
        {
          ...book,
          async loadSection(path, signal) {
            const chapter = await book.loadSection(path, signal);
            if (path === initialPath && !signal.aborted) {
              queueMicrotask(() => queueMicrotask(reportInitialPreview));
            }
            return chapter;
          },
        },
        context.locale,
      );
      return { dispose, captureImage: viewport.captureImage };
    } catch (error) {
      if (error instanceof ProtectedBookError && !lifetime.signal.aborted) {
        worker?.dispose();
        root.textContent = selectMessages(context.locale, { en: { text: "DRM-protected books, dictionaries and Print Replica are not supported." }, "zh-CN": { text: "不支持受 DRM 保护的电子书、词典或 Print Replica。" } }).text;
        root.setAttribute("role", "status"); context.container.append(root); return { dispose };
      }
      dispose();
      if (isViewerAbortError(error)) throw error;
      const code = error instanceof ViewerError ? error.code : "invalid-file";
      throw new ViewerError(code, code === "resource-limit" ? copy.limit : code === "unsupported-environment" ? copy.environment : copy.invalid, { cause: error });
    }
  },
};

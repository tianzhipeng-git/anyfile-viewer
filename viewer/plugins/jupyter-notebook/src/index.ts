import { ViewerError, selectMessages, type FileViewerPlugin, type OpenViewerContext } from "@anyfile/viewer-protocol";

import { readNotebook } from "./load";
import { jupyterNotebookManifest } from "./manifest";
import { createNotebookView } from "./ui";

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && (error as { name?: unknown }).name === "AbortError";
}

async function openNotebook(context: OpenViewerContext) {
  const { container, file, locale, reportProgress, signal } = context;
  const copy = selectMessages(locale, {
    en: {
      reading: "Reading notebook…",
      rendering: "Preparing cells…",
      ready: "Notebook opened",
      invalid: "The file is not a valid Jupyter notebook.",
      tooLarge: "The notebook exceeds the 128 MiB limit.",
    },
    "zh-CN": {
      reading: "正在读取 notebook…",
      rendering: "正在整理单元格…",
      ready: "Notebook 已打开",
      invalid: "文件不是有效的 Jupyter notebook。",
      tooLarge: "notebook 文件超过 128 MiB 上限。",
    },
  });

  let view: { root: HTMLElement; dispose(): void } | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    view?.dispose();
  };

  try {
    reportProgress({ stage: "reading", message: copy.reading, loaded: 0, total: file.size });
    const document = await readNotebook(file, signal);
    if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
    reportProgress({ stage: "rendering", message: copy.rendering });
    view = createNotebookView(file.name, document, locale);
    if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
    container.append(view.root);
    signal.addEventListener("abort", dispose, { once: true });
    reportProgress({ stage: "ready", message: copy.ready });
    return { dispose };
  } catch (error) {
    dispose();
    if (error instanceof ViewerError || isAbortError(error)) throw error;
    throw new ViewerError("invalid-file", copy.invalid, { cause: error });
  }
}

export const jupyterNotebookViewer: FileViewerPlugin = { manifest: jupyterNotebookManifest, open: openNotebook };
export { jupyterNotebookManifest } from "./manifest";

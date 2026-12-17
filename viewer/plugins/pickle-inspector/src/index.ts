import { ViewerError, selectMessages, type FileViewerPlugin, type OpenViewerContext } from "@anyfile/viewer-protocol";

import { pickleInspectorManifest } from "./manifest";
import { loadPickleDocument } from "./parser";
import { createPickleView } from "./ui";

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && (error as { name?: unknown }).name === "AbortError";
}

async function openPickleInspector(context: OpenViewerContext) {
  const { container, file, locale, reportProgress, signal } = context;
  const copy = selectMessages(locale, {
    en: {
      reading: "Reading pickle structure…",
      rendering: "Preparing the inspection view…",
      ready: "Pickle inspected",
      invalid: "The file is not a valid Python pickle or PyTorch checkpoint.",
      tooLarge: "The pickle exceeds the 256 MiB limit.",
    },
    "zh-CN": {
      reading: "正在读取 pickle 结构…",
      rendering: "正在准备检查视图…",
      ready: "pickle 检查完成",
      invalid: "文件不是有效的 Python pickle 或 PyTorch 检查点。",
      tooLarge: "pickle 文件超过 256 MiB 上限。",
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
    const document = await loadPickleDocument(file, signal);
    if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
    reportProgress({ stage: "rendering", message: copy.rendering });
    view = createPickleView(file.name, document, locale);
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

export const pickleInspectorViewer: FileViewerPlugin = { manifest: pickleInspectorManifest, open: openPickleInspector };
export { pickleInspectorManifest } from "./manifest";

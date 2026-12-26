import {
  ViewerError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
} from "@anyfile/viewer-protocol";

import { minidumpManifest } from "./manifest";
import { parseMinidump } from "./minidump";
import { createMinidumpView } from "./ui";

async function openMinidump(context: OpenViewerContext) {
  const { container, file, reportProgress, reportPreview, signal } = context;
  const copy = selectMessages(context.locale, {
    "zh-CN": {
      parsing: "正在解析崩溃转储…",
      ready: "崩溃转储已打开",
      invalid: "文件不是受支持的 Minidump 崩溃转储。",
      limit: "崩溃转储超出浏览器安全解析上限。",
    },
    en: {
      parsing: "Parsing crash dump…",
      ready: "Crash dump opened",
      invalid: "The file is not a supported minidump crash dump.",
      limit: "The crash dump exceeds browser safety limits.",
    },
  });

  let view: { root: HTMLElement; dispose(): void } | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    view?.dispose();
    view = undefined;
  };

  try {
    reportProgress({ stage: "parsing", message: copy.parsing });
    const report = await parseMinidump(file, signal);
    if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
    view = createMinidumpView(file.name, report, context.locale);
    container.append(view.root);
    signal.addEventListener("abort", dispose, { once: true });
    reportProgress({ stage: "ready", message: copy.ready });
    reportPreview?.({ outcome: "success", kind: "structure" });
    return { dispose };
  } catch (error) {
    dispose();
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    const code = error instanceof ViewerError ? error.code : "invalid-file";
    const message = code === "resource-limit" ? copy.limit : copy.invalid;
    throw new ViewerError(code, message, { cause: error });
  }
}

export const minidumpViewer: FileViewerPlugin = {
  manifest: minidumpManifest,
  open: openMinidump,
};
export { minidumpManifest } from "./manifest";

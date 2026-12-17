import { ViewerError, selectMessages, type FileViewerPlugin, type OpenViewerContext } from "@anyfile/viewer-protocol";

import { readOfxStatement } from "./load";
import { ofxStatementManifest } from "./manifest";
import { createOfxView } from "./ui";

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && (error as { name?: unknown }).name === "AbortError";
}

async function openOfxStatement(context: OpenViewerContext) {
  const { container, file, locale, reportProgress, signal } = context;
  const copy = selectMessages(locale, {
    en: {
      reading: "Reading statement…",
      rendering: "Preparing transactions…",
      ready: "Statement opened",
      invalid: "The file is not a valid OFX statement.",
      tooLarge: "The statement exceeds the 128 MiB limit.",
    },
    "zh-CN": {
      reading: "正在读取对账单…",
      rendering: "正在整理交易记录…",
      ready: "对账单已打开",
      invalid: "文件不是有效的 OFX 对账单。",
      tooLarge: "对账单文件超过 128 MiB 上限。",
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
    const document = await readOfxStatement(file, signal);
    if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
    reportProgress({ stage: "rendering", message: copy.rendering });
    view = createOfxView(file.name, document, locale);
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

export const ofxStatementViewer: FileViewerPlugin = { manifest: ofxStatementManifest, open: openOfxStatement };
export { ofxStatementManifest } from "./manifest";

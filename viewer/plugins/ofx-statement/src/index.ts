import {
  ViewerError,
  isViewerAbortError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
} from "@anyfile/viewer-protocol";

import { readOfxStatement } from "./load";
import { ofxStatementManifest } from "./manifest";
import { createOfxView } from "./ui";

async function openOfxStatement(context: OpenViewerContext) {
  const { container, file, locale, reportPreview, reportProgress, signal } = context;
  const copy = selectMessages(locale, {
    en: {
      reading: "Reading statement…",
      rendering: "Preparing transactions…",
      ready: "Statement opened",
      invalid: "The file is not a valid OFX statement.",
    },
    "zh-CN": {
      reading: "正在读取对账单…",
      rendering: "正在整理交易记录…",
      ready: "对账单已打开",
      invalid: "文件不是有效的 OFX 对账单。",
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
    reportPreview?.({ outcome: "success", kind: "structure" });
    return { dispose };
  } catch (error) {
    dispose();
    if (error instanceof ViewerError || isViewerAbortError(error)) throw error;
    throw new ViewerError("invalid-file", copy.invalid, { cause: error });
  }
}

export const ofxStatementViewer: FileViewerPlugin = { manifest: ofxStatementManifest, open: openOfxStatement };
export { ofxStatementManifest } from "./manifest";

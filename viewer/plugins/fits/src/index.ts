import {
  ViewerError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
} from "@anyfile/viewer-protocol";

import { parseFitsStructure } from "./fits";
import { fitsManifest } from "./manifest";
import { createFitsView } from "./ui";

async function openFits(context: OpenViewerContext) {
  const { container, file, reportProgress, reportPreview, signal, locale } = context;
  const copy = selectMessages(locale, {
    "zh-CN": {
      parsing: "正在解析 FITS 头…",
      ready: "FITS 文件已打开",
      invalid: "文件不是受支持的 FITS 文件。",
      limit: "FITS 文件超出浏览器安全解析上限。",
    },
    en: {
      parsing: "Parsing FITS headers…",
      ready: "FITS file opened",
      invalid: "The file is not a supported FITS file.",
      limit: "The FITS file exceeds browser safety limits.",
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
    const document = await parseFitsStructure(file, signal);
    if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
    view = createFitsView(file, document, locale, signal);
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

export const fitsViewer: FileViewerPlugin = {
  manifest: fitsManifest,
  open: openFits,
};
export { fitsManifest } from "./manifest";

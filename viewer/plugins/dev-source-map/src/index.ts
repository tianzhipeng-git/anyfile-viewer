import { ViewerError, selectMessages, type FileViewerPlugin, type OpenViewerContext } from "@anyfile/viewer-protocol";

import { devSourceMapManifest } from "./manifest";
import { MAX_SOURCE_MAP_BYTES, parseSourceMap } from "./parser";
import { createSourceMapView } from "./ui";

async function openSourceMap(context: OpenViewerContext) {
  const { container, file, reportProgress, signal } = context;
  const copy = selectMessages(context.locale, { "zh-CN": {
    parsing: "正在解析 source map…", ready: "Source map 已打开", invalid: "文件不是有效的 ECMA-426 source map。",
    fileTooLarge: "Source map 文件超过 128 MiB 安全上限。", limit: "Source map 超出安全解析上限。",
  }, en: {
    parsing: "Parsing source map…", ready: "Source map opened", invalid: "The file is not a valid ECMA-426 source map.",
    fileTooLarge: "The source map file exceeds the 128 MiB safe limit.", limit: "The source map exceeds safe parsing limits.",
  } });
  let view: { root: HTMLElement; dispose(): void } | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    view?.dispose();
  };
  try {
    if (file.size > MAX_SOURCE_MAP_BYTES) throw new ViewerError("resource-limit", copy.fileTooLarge);
    reportProgress({ stage: "parsing", message: copy.parsing });
    const document = await parseSourceMap(file, signal);
    if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
    view = createSourceMapView(file.name, document, context.locale);
    container.append(view.root);
    signal.addEventListener("abort", dispose, { once: true });
    reportProgress({ stage: "ready", message: copy.ready });
    return { dispose };
  } catch (error) {
    dispose();
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    if (error instanceof ViewerError && error.code === "resource-limit") {
      throw new ViewerError("resource-limit", file.size > MAX_SOURCE_MAP_BYTES ? copy.fileTooLarge : copy.limit, { cause: error });
    }
    throw new ViewerError(error instanceof ViewerError ? error.code : "invalid-file", copy.invalid, { cause: error });
  }
}

export const devSourceMapViewer: FileViewerPlugin = { manifest: devSourceMapManifest, open: openSourceMap };
export { devSourceMapManifest } from "./manifest";

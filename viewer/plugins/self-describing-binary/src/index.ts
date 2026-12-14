import {
  ViewerError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
  abortError,
} from "@anyfile/viewer-protocol";

import { selfDescribingBinaryManifest } from "./manifest";
import { loadFromBlob } from "./load";
import { DecodeError } from "./values";
import { createSelfDescribingView } from "./ui";

function isAbortError(error: unknown) {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}

async function openSelfDescribing(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, locale, reportPreview, reportProgress, signal } = context;
  const copy = selectMessages(locale, {
    en: {
      reading: "Reading document…",
      rendering: "Preparing document…",
      ready: "Document opened",
      invalid: "The file is damaged or is not a valid BSON, CBOR, or MessagePack document.",
      limit: "The document exceeds the 64 MiB limit.",
    },
    "zh-CN": {
      reading: "正在读取文档…",
      rendering: "正在整理文档…",
      ready: "文档已打开",
      invalid: "文件已损坏，或不是有效的 BSON / CBOR / MessagePack 文档。",
      limit: "文档超过 64 MiB 上限，无法打开。",
    },
  });
  let view: ReturnType<typeof createSelfDescribingView> | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    view?.dispose();
  };

  try {
    reportProgress({ stage: "reading", message: copy.reading, loaded: 0, total: file.size });
    const result = await loadFromBlob(file, file.name, signal);
    if (signal.aborted) throw abortError();
    reportProgress({ stage: "rendering", message: copy.rendering });
    view = createSelfDescribingView(file.name, result.format, result.value, locale);
    if (signal.aborted) throw abortError();
    container.append(view.root);
    signal.addEventListener("abort", dispose, { once: true });
    reportProgress({ stage: "ready", message: copy.ready, loaded: file.size, total: file.size });
    reportPreview?.({ outcome: "success", kind: "structure" });
    return { dispose };
  } catch (error) {
    dispose();
    if (error instanceof ViewerError || isAbortError(error)) throw error;
    if (error instanceof DecodeError) {
      const message = error.code === "resource-limit" ? copy.limit : copy.invalid;
      throw new ViewerError(error.code, message, { cause: error });
    }
    throw new ViewerError("invalid-file", copy.invalid, { cause: error });
  }
}

export const selfDescribingBinaryViewer: FileViewerPlugin = {
  manifest: selfDescribingBinaryManifest,
  open: openSelfDescribing,
};
export { selfDescribingBinaryManifest } from "./manifest";

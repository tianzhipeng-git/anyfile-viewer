import {
  ViewerError,
  abortError,
  isViewerAbortError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
} from "@anyfile/viewer-protocol";

import { garminFitManifest } from "./manifest";
import { createFileSource, readFitDocument } from "./parse";
import { createFitView } from "./ui";

async function openFit(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, locale, reportPreview, reportProgress, signal } = context;
  const copy = selectMessages(locale, {
    en: { reading: "Reading FIT records…", rendering: "Preparing activity summary…", ready: "FIT activity opened", invalid: "The file is damaged or is not a valid FIT activity file." },
    "zh-CN": { reading: "正在读取 FIT 记录…", rendering: "正在整理运动摘要…", ready: "FIT 运动记录已打开", invalid: "文件已损坏，或不是有效的 FIT 运动记录文件。" },
  });
  let view: ReturnType<typeof createFitView> | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    view?.dispose();
  };

  try {
    reportProgress({ stage: "reading", message: copy.reading, loaded: 0, total: file.size });
    const document = await readFitDocument(createFileSource(file), signal);
    if (signal.aborted) throw abortError();
    reportProgress({ stage: "rendering", message: copy.rendering });
    view = createFitView(document, file.name, locale);
    if (signal.aborted) throw abortError();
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

export const garminFitViewer: FileViewerPlugin = { manifest: garminFitManifest, open: openFit };
export { garminFitManifest } from "./manifest";

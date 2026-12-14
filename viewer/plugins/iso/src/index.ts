import {
  ViewerError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
  abortError,
} from "@anyfile/viewer-protocol";

import { IsoParseError, type IsoImage } from "./iso9660";
import { blobReader, loadIso } from "./load";
import { isoManifest } from "./manifest";
import { createIsoView } from "./ui";

function isAbortError(error: unknown) {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}

async function openIso(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, locale, reportProgress, reportPreview, signal } = context;
  const copy = selectMessages(locale, {
    en: {
      reading: "Reading disc image…",
      parsing: "Parsing ISO 9660 file system…",
      ready: "Disc image opened",
      invalid: "The file is damaged or is not a readable ISO 9660 disc image.",
    },
    "zh-CN": {
      reading: "正在读取光盘镜像…",
      parsing: "正在解析 ISO 9660 文件系统…",
      ready: "光盘镜像已打开",
      invalid: "文件已损坏，或不是可读取的 ISO 9660 光盘镜像。",
    },
  });
  let view: ReturnType<typeof createIsoView> | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    view?.dispose();
  };

  try {
    reportProgress({ stage: "reading", message: copy.reading, loaded: 0, total: file.size });
    const reader = blobReader(file, signal);
    reportProgress({ stage: "parsing", message: copy.parsing });
    let image: IsoImage;
    try {
      image = await loadIso(reader, file.size, signal);
    } catch (error) {
      if (isAbortError(error)) throw error;
      if (error instanceof IsoParseError) throw new ViewerError("invalid-file", copy.invalid, { cause: error });
      throw error;
    }
    if (signal.aborted) throw abortError();

    view = createIsoView({ image, fileName: file.name, locale });
    container.append(view.root);
    signal.addEventListener("abort", dispose, { once: true });
    reportProgress({ stage: "ready", message: copy.ready });
    reportPreview?.({ outcome: "success", kind: "structure" });
    return { dispose };
  } catch (error) {
    dispose();
    if (error instanceof ViewerError || isAbortError(error)) throw error;
    throw new ViewerError("invalid-file", copy.invalid, { cause: error });
  }
}

export const isoViewer: FileViewerPlugin = { manifest: isoManifest, open: openIso };
export { isoManifest } from "./manifest";

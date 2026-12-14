import {
  ViewerError,
  abortError,
  isViewerAbortError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
} from "@anyfile/viewer-protocol";

import {
  createTextDecoder,
  detectFileMode,
  parseDelimitedLine,
} from "./format";
import { largeLogManifest } from "./manifest";
import { mountLargeLogUi } from "./ui";
import { decodeWindowRow, readLogWindow } from "./window";

async function openLargeLog(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, locale, reportProgress, reportPreview, signal } = context;
  const copy = selectMessages(locale, {
    "zh-CN": {
      reading: "正在读取首屏窗口…",
      ready: "流式日志查看器已就绪",
      failed: "无法打开该日志或文本文件。",
      binary: "文件包含二进制内容，无法作为纯文本或日志查看。",
    },
    en: {
      reading: "Reading initial stream window…",
      ready: "Streaming log viewer ready",
      failed: "Unable to open this log or text file.",
      binary: "This file appears to be binary rather than plain text or logs.",
    },
  });

  if (signal.aborted) throw abortError();

  try {
    reportProgress({ stage: "reading", message: copy.reading, loaded: 0, total: file.size });
    const initialWindow = await readLogWindow(file, 0, false, signal);
    if (signal.aborted) throw abortError();

    // Reject binary files even if opened directly without probe.
    const checkLen = Math.min(initialWindow.bytes.byteLength, 64 * 1024);
    for (let i = 0; i < checkLen; i += 1) {
      if (initialWindow.bytes[i] === 0) {
        throw new ViewerError("invalid-file", copy.binary);
      }
    }

    const decoder = createTextDecoder("utf-8");
    const sampleLines = initialWindow.rows
      .slice(0, 12)
      .map((row) => decodeWindowRow(initialWindow, row, decoder));
    const mode = detectFileMode(file.name, sampleLines.join("\n"));

    let headers: string[] = [];
    if ((mode === "csv" || mode === "tsv") && sampleLines.length > 0) {
      headers = parseDelimitedLine(sampleLines[0], mode === "tsv" ? "\t" : ",");
    }

    const controller = mountLargeLogUi({
      container,
      file,
      locale,
      mode,
      headers,
      initialWindow,
      signal,
    });

    reportProgress({ stage: "ready", message: copy.ready, loaded: file.size, total: file.size });
    reportPreview?.({ outcome: "success", kind: "structure" });
    return controller;
  } catch (error) {
    if (isViewerAbortError(error) || error instanceof ViewerError) throw error;
    throw new ViewerError("open-failed", copy.failed, { cause: error });
  }
}

export const largeLogViewer: FileViewerPlugin = {
  manifest: largeLogManifest,
  open: openLargeLog,
};

export { largeLogManifest } from "./manifest";
export { LARGE_FILE_AUTO_ROUTE_BYTES, probeLargeLog } from "./probe";

import {
  ViewerError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
  abortError,
  readBlob,
} from "@anyfile/viewer-protocol";

import { captureLegacyOfficePage } from "./capture";
import { CfbfError } from "./cfbf";
import { DocParseError } from "./doc";
import { legacyOfficeManifest } from "./manifest";
import { MAX_FILE_BYTES } from "./model";
import { LegacyOfficeInvalidFile, parseLegacyOfficeBytes } from "./parse";
import { PptParseError } from "./ppt";
import { renderLegacyOffice, type RenderedViewer } from "./renderer";
import { RtfParseError } from "./rtf";

function getCopy(locale: OpenViewerContext["locale"]) {
  return selectMessages(locale, {
    "zh-CN": {
      reading: "正在读取旧版 Office 文档…",
      parsing: "正在解析文档结构…",
      rendering: "正在渲染文档…",
      ready: "文档已打开",
      invalid: "文件内容不是受支持的 DOC、PPT 或 RTF 文档。",
      encrypted: "暂不支持受密码保护或加密的旧版 Office 文档。",
      tooLarge: "文档超过浏览器安全资源上限（128 MiB）。",
    },
    en: {
      reading: "Reading legacy Office document…",
      parsing: "Parsing document structure…",
      rendering: "Rendering document…",
      ready: "Document opened",
      invalid: "The file is not a valid DOC, PPT, or RTF document.",
      encrypted: "Password-protected or encrypted legacy Office files are not supported.",
      tooLarge: "The document exceeds the browser-safe resource limit (128 MiB).",
    },
  });
}

function parseLegacyOfficeBytesForLocale(bytes: Uint8Array, fileName: string, copy: ReturnType<typeof getCopy>) {
  try {
    return parseLegacyOfficeBytes(bytes, fileName);
  } catch (error) {
    if (error instanceof LegacyOfficeInvalidFile) {
      throw new ViewerError("invalid-file", copy.invalid, { cause: error });
    }
    throw error;
  }
}

async function openLegacyOffice(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, reportProgress, reportPreview, signal, locale } = context;
  const copy = getCopy(locale);
  let rendered: RenderedViewer | undefined;
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    rendered?.dispose();
  };

  try {
    if (signal.aborted) throw abortError();
    if (file.size > MAX_FILE_BYTES) {
      throw new ViewerError("resource-limit", copy.tooLarge);
    }

    reportProgress({ stage: "reading", message: copy.reading, loaded: 0, total: file.size });
    const bytes = await readBlob(file.slice(0, file.size), signal);
    if (signal.aborted) throw abortError();

    reportProgress({ stage: "parsing", message: copy.parsing, loaded: file.size, total: file.size });
    const model = parseLegacyOfficeBytesForLocale(bytes, file.name, copy);
    if (signal.aborted) throw abortError();

    reportProgress({ stage: "rendering", message: copy.rendering, loaded: file.size, total: file.size });
    rendered = renderLegacyOffice(model, file.name, locale);
    if (signal.aborted || disposed) {
      rendered.dispose();
      throw abortError();
    }

    container.append(rendered.root);
    signal.addEventListener("abort", dispose, { once: true });
    reportProgress({ stage: "ready", message: copy.ready });
    reportPreview?.({ outcome: "success", kind: "static" });
    return {
      dispose,
      captureImage(options) {
        if (disposed || !rendered) return Promise.reject(new ViewerError("open-failed", "Legacy Office viewer has been disposed."));
        return captureLegacyOfficePage(rendered.root, model, options, signal);
      },
    };
  } catch (error) {
    dispose();
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    if (error instanceof ViewerError) throw error;
    if (error instanceof CfbfError || error instanceof DocParseError || error instanceof PptParseError || error instanceof RtfParseError) {
      if (error.code === "resource-limit") {
        throw new ViewerError("resource-limit", copy.tooLarge, { cause: error });
      }
      const message = /encrypted|password/i.test(error.message) ? copy.encrypted : copy.invalid;
      throw new ViewerError("invalid-file", message, { cause: error });
    }
    throw new ViewerError("invalid-file", copy.invalid, { cause: error });
  }
}

export const legacyOfficeViewer: FileViewerPlugin = {
  manifest: legacyOfficeManifest,
  open: openLegacyOffice,
};

export { legacyOfficeManifest } from "./manifest";

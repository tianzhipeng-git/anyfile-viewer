import {
  ViewerError,
  localizeText,
  type FileViewerPlugin,
  type LocalizedText,
} from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { minidumpManifest } from "./manifest";
import { parseMinidump } from "./minidump";
import { createMinidumpView } from "./ui";

const INVALID_MESSAGE: LocalizedText = {
  en: "The file is not a supported minidump crash dump.",
  "zh-CN": "文件不是受支持的 Minidump 崩溃转储。",
};

const LIMIT_MESSAGE: LocalizedText = {
  en: "The crash dump exceeds browser safety limits.",
  "zh-CN": "崩溃转储超出浏览器安全解析上限。",
};

export const minidumpViewer: FileViewerPlugin = createInspectorViewer({
  manifest: minidumpManifest,
  messages: {
    ready: { en: "Crash dump opened", "zh-CN": "崩溃转储已打开" },
    invalid: INVALID_MESSAGE,
  },
  load({ file, locale, reportProgress, signal }) {
    reportProgress({
      stage: "parsing",
      message: localizeText(
        { en: "Parsing crash dump…", "zh-CN": "正在解析崩溃转储…" },
        locale,
      ),
    });
    return parseMinidump(file, signal);
  },
  render(report, { file, locale }) {
    return createMinidumpView(file.name, report, locale);
  },
  mapError(error, { locale }) {
    if (error instanceof ViewerError) {
      const message = localizeText(
        error.code === "resource-limit" ? LIMIT_MESSAGE : INVALID_MESSAGE,
        locale,
      );
      return new ViewerError(error.code, message, { cause: error });
    }
    return undefined;
  },
});

export { minidumpManifest } from "./manifest";

import { localizeText, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { harManifest } from "./manifest";
import { readHar } from "./parse";
import { createHarView } from "./ui";

const MESSAGES = {
  reading: { en: "Reading HAR file…", "zh-CN": "正在读取 HAR 文件…" },
  rendering: { en: "Preparing network requests…", "zh-CN": "正在整理网络请求…" },
  ready: { en: "HAR file opened", "zh-CN": "HAR 文件已打开" },
  invalid: {
    en: "The file is damaged or is not a valid HAR file.",
    "zh-CN": "文件已损坏，或内容不是有效的 HAR。",
  },
} as const;

export const harViewer: FileViewerPlugin = createInspectorViewer({
  manifest: harManifest,
  messages: { ready: MESSAGES.ready, invalid: MESSAGES.invalid },
  load({ file, locale, reportProgress, signal }) {
    reportProgress({
      stage: "reading",
      message: localizeText(MESSAGES.reading, locale),
      loaded: 0,
      total: file.size,
    });
    return readHar(file, signal, reportProgress, locale);
  },
  render(document, { file, locale, reportProgress }) {
    reportProgress({ stage: "rendering", message: localizeText(MESSAGES.rendering, locale) });
    return createHarView(file.name, document, locale);
  },
});

export { harManifest } from "./manifest";

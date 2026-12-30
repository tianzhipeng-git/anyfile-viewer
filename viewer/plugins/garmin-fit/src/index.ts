import { localizeText, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { garminFitManifest } from "./manifest";
import { createFileSource, readFitDocument } from "./parse";
import { createFitView } from "./ui";

const MESSAGES = {
  reading: { en: "Reading FIT records…", "zh-CN": "正在读取 FIT 记录…" },
  rendering: { en: "Preparing activity summary…", "zh-CN": "正在整理运动摘要…" },
  ready: { en: "FIT activity opened", "zh-CN": "FIT 运动记录已打开" },
  invalid: {
    en: "The file is damaged or is not a valid FIT activity file.",
    "zh-CN": "文件已损坏，或不是有效的 FIT 运动记录文件。",
  },
} as const;

export const garminFitViewer: FileViewerPlugin = createInspectorViewer({
  manifest: garminFitManifest,
  messages: { ready: MESSAGES.ready, invalid: MESSAGES.invalid },
  load({ file, locale, reportProgress, signal }) {
    reportProgress({
      stage: "reading",
      message: localizeText(MESSAGES.reading, locale),
      loaded: 0,
      total: file.size,
    });
    return readFitDocument(createFileSource(file), signal);
  },
  render(document, { file, locale, reportProgress }) {
    reportProgress({ stage: "rendering", message: localizeText(MESSAGES.rendering, locale) });
    return createFitView(document, file.name, locale);
  },
});

export { garminFitManifest } from "./manifest";

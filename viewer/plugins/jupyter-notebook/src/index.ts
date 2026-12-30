import { localizeText, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { readNotebook } from "./load";
import { jupyterNotebookManifest } from "./manifest";
import { createNotebookView } from "./ui";

const MESSAGES = {
  reading: { en: "Reading notebook…", "zh-CN": "正在读取 notebook…" },
  rendering: { en: "Preparing cells…", "zh-CN": "正在整理单元格…" },
  ready: { en: "Notebook opened", "zh-CN": "Notebook 已打开" },
  invalid: {
    en: "The file is not a valid Jupyter notebook.",
    "zh-CN": "文件不是有效的 Jupyter notebook。",
  },
} as const;

export const jupyterNotebookViewer: FileViewerPlugin = createInspectorViewer({
  manifest: jupyterNotebookManifest,
  messages: { ready: MESSAGES.ready, invalid: MESSAGES.invalid },
  load({ file, locale, reportProgress, signal }) {
    reportProgress({
      stage: "reading",
      message: localizeText(MESSAGES.reading, locale),
      loaded: 0,
      total: file.size,
    });
    return readNotebook(file, signal);
  },
  render(document, { file, locale, reportProgress }) {
    reportProgress({ stage: "rendering", message: localizeText(MESSAGES.rendering, locale) });
    return createNotebookView(file.name, document, locale);
  },
});

export { jupyterNotebookManifest } from "./manifest";

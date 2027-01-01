import { localizeText, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { pickleInspectorManifest } from "./manifest";
import { loadPickleDocument } from "./parser";
import { createPickleView } from "./ui";

export const pickleInspectorViewer: FileViewerPlugin = createInspectorViewer({
  manifest: pickleInspectorManifest,
  messages: {
    ready: { en: "Pickle inspected", "zh-CN": "pickle 检查完成" },
    invalid: {
      en: "The file is not a valid Python pickle or PyTorch checkpoint.",
      "zh-CN": "文件不是有效的 Python pickle 或 PyTorch 检查点。",
    },
  },
  load({ file, locale, reportProgress, signal }) {
    reportProgress({
      stage: "reading",
      message: localizeText(
        { en: "Reading pickle structure…", "zh-CN": "正在读取 pickle 结构…" },
        locale,
      ),
      loaded: 0,
      total: file.size,
    });
    return loadPickleDocument(file, signal);
  },
  render(document, { file, locale, reportProgress }) {
    reportProgress({
      stage: "rendering",
      message: localizeText(
        { en: "Preparing the inspection view…", "zh-CN": "正在准备检查视图…" },
        locale,
      ),
    });
    return createPickleView(file.name, document, locale);
  },
});

export { pickleInspectorManifest } from "./manifest";

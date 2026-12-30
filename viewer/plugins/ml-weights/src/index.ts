import { localizeText, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { mlWeightsManifest } from "./manifest";
import { readModel } from "./parse";
import { createModelView } from "./ui";

export const mlWeightsViewer: FileViewerPlugin = createInspectorViewer({
  manifest: mlWeightsManifest,
  messages: {
    ready: { en: "Model weights opened", "zh-CN": "模型权重已打开" },
    invalid: {
      en: "The file is damaged or is not a valid safetensors/GGUF model.",
      "zh-CN": "文件已损坏，或不是有效的 safetensors/GGUF 模型。",
    },
  },
  load({ file, locale, reportProgress, signal }) {
    reportProgress({
      stage: "reading",
      message: localizeText(
        { en: "Reading model weights…", "zh-CN": "正在读取模型权重…" },
        locale,
      ),
      loaded: 0,
      total: file.size,
    });
    return readModel(file, signal, reportProgress, locale);
  },
  render(document, { locale, reportProgress }) {
    reportProgress({
      stage: "rendering",
      message: localizeText(
        { en: "Preparing tensor list…", "zh-CN": "正在整理张量清单…" },
        locale,
      ),
    });
    return createModelView(document, locale);
  },
});

export { mlWeightsManifest } from "./manifest";

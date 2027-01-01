import { localizeText, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { readOfxStatement } from "./load";
import { ofxStatementManifest } from "./manifest";
import { createOfxView } from "./ui";

export const ofxStatementViewer: FileViewerPlugin = createInspectorViewer({
  manifest: ofxStatementManifest,
  messages: {
    ready: { en: "Statement opened", "zh-CN": "对账单已打开" },
    invalid: {
      en: "The file is not a valid OFX statement.",
      "zh-CN": "文件不是有效的 OFX 对账单。",
    },
  },
  load({ file, locale, reportProgress, signal }) {
    reportProgress({
      stage: "reading",
      message: localizeText(
        { en: "Reading statement…", "zh-CN": "正在读取对账单…" },
        locale,
      ),
      loaded: 0,
      total: file.size,
    });
    return readOfxStatement(file, signal);
  },
  render(document, { file, locale, reportProgress }) {
    reportProgress({
      stage: "rendering",
      message: localizeText(
        { en: "Preparing transactions…", "zh-CN": "正在整理交易记录…" },
        locale,
      ),
    });
    return createOfxView(file.name, document, locale);
  },
});

export { ofxStatementManifest } from "./manifest";

import { localizeText, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { readBiReport } from "./load";
import { biReportManifest } from "./manifest";
import { createBiReportView } from "./ui";

export const biReportViewer: FileViewerPlugin = createInspectorViewer({
  manifest: biReportManifest,
  messages: {
    ready: { en: "BI report opened", "zh-CN": "商业智能报表已打开" },
    invalid: {
      en: "The file is not a valid Power BI or Tableau report.",
      "zh-CN": "文件不是有效的 Power BI 或 Tableau 报表。",
    },
  },
  load({ file, locale, reportProgress, signal }) {
    reportProgress({
      stage: "reading",
      message: localizeText(
        { en: "Reading BI report…", "zh-CN": "正在读取商业智能报表…" },
        locale,
      ),
      loaded: 0,
      total: file.size,
    });
    return readBiReport(file, file.name, signal);
  },
  render(document, { locale, reportProgress }) {
    reportProgress({
      stage: "rendering",
      message: localizeText(
        { en: "Preparing data model and pages…", "zh-CN": "正在整理数据模型与页面…" },
        locale,
      ),
    });
    return createBiReportView(document, locale);
  },
});

export { biReportManifest } from "./manifest";

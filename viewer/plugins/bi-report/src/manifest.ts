import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const biReportManifest: ViewerPluginManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "bi-report",
  name: {
    en: "BI Report Viewer",
    "zh-CN": "商业智能报表查看器",
  },
  formats: [
    {
      name: {
        en: "Power BI Report",
        "zh-CN": "Power BI 报表",
      },
      extensions: [".pbix", ".pbit"],
      mimeTypes: ["application/x-powerbi-report"],
    },
    {
      name: {
        en: "Tableau Workbook",
        "zh-CN": "Tableau 工作簿",
      },
      extensions: [".twb", ".twbx"],
      mimeTypes: ["application/x-tableau-workbook"],
    },
  ],
  workspaceAccess: "none",
};

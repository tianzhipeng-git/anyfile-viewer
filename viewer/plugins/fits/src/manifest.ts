import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const fitsManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "fits",
  name: { en: "FITS astronomy data viewer", "zh-CN": "FITS 天文数据查看器" },
  formats: [{
    name: { en: "FITS astronomy image and table", "zh-CN": "FITS 天文图像与表格" },
    extensions: [".fits", ".fts"],
    mimeTypes: ["image/fits", "application/fits", "application/octet-stream"],
  }],
  workspaceAccess: "none",
} as const satisfies ViewerPluginManifest;

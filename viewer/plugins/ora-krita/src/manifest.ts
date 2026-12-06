import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const oraKritaManifest: ViewerPluginManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "ora-krita",
  name: { en: "OpenRaster & Krita viewer", "zh-CN": "OpenRaster 与 Krita 查看器" },
  formats: [
    {
      name: { en: "OpenRaster image", "zh-CN": "OpenRaster 图像" },
      extensions: [".ora"],
      mimeTypes: ["image/openraster"],
    },
    {
      name: { en: "Krita document", "zh-CN": "Krita 文档" },
      extensions: [".kra"],
      mimeTypes: ["application/x-krita"],
    },
  ],
  workspaceAccess: "none",
};

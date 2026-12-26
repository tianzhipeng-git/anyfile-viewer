import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const openDocumentManifest: ViewerPluginManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "opendocument",
  name: { en: "OpenDocument viewer", "zh-CN": "OpenDocument 查看器" },
  formats: [
    {
      name: { en: "OpenDocument Text", "zh-CN": "OpenDocument 文稿" },
      extensions: [".odt"],
      mimeTypes: ["application/vnd.oasis.opendocument.text"],
    },
    {
      name: { en: "OpenDocument Presentation", "zh-CN": "OpenDocument 演示文稿" },
      extensions: [".odp"],
      mimeTypes: ["application/vnd.oasis.opendocument.presentation"],
    },
  ],
  workspaceAccess: "none",
};

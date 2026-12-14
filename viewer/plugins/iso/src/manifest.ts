import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const isoManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "iso-image",
  name: { en: "ISO 9660 disc image viewer", "zh-CN": "ISO 9660 光盘镜像查看器" },
  formats: [
    {
      name: { en: "ISO 9660 disc image", "zh-CN": "ISO 9660 光盘镜像" },
      extensions: [".iso"],
      mimeTypes: ["application/x-iso9660-image"],
    },
  ],
  workspaceAccess: "none",
} as const satisfies ViewerPluginManifest;

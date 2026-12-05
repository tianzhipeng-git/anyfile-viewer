import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const gpuTextureManifest: ViewerPluginManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "gpu-texture",
  name: {
    en: "GPU texture viewer",
    "zh-CN": "GPU 纹理查看器",
  },
  formats: [
    {
      name: {
        en: "DirectDraw Surface texture",
        "zh-CN": "DirectDraw Surface 纹理",
      },
      extensions: [".dds"],
      mimeTypes: ["image/vnd-ms.dds", "image/x-dds", "application/octet-stream"],
    },
    {
      name: {
        en: "Khronos KTX texture",
        "zh-CN": "Khronos KTX 纹理",
      },
      extensions: [".ktx", ".ktx2"],
      mimeTypes: ["image/ktx", "image/ktx2", "application/octet-stream"],
    },
  ],
  workspaceAccess: "none",
};

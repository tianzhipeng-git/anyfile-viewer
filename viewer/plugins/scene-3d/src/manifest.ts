import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const scene3dManifest: ViewerPluginManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "scene-3d",
  name: { en: "USD 3D Scene & Gaussian Splat Viewer", "zh-CN": "USD 3D 场景与高斯泼溅查看器" },
  formats: [
    {
      name: { en: "OpenUSD 3D Scene", "zh-CN": "OpenUSD 3D 场景" },
      extensions: [".usdz", ".usd", ".usda", ".usdc"],
      mimeTypes: ["model/vnd.usdz+zip", "model/vnd.usd"],
    },
    {
      name: { en: "3D Gaussian Splatting", "zh-CN": "3D 高斯泼溅" },
      extensions: [".splat", ".spz"],
    },
  ],
  workspaceAccess: "none",
};

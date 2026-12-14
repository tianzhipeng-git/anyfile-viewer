import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const coreldrawManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "coreldraw",
  name: { en: "CorelDRAW viewer", "zh-CN": "CorelDRAW 查看器" },
  formats: [
    { name: { en: "CorelDRAW vector drawing", "zh-CN": "CorelDRAW 矢量图形" }, extensions: [".cdr", ".cdt"] },
    { name: { en: "Corel Presentation Exchange", "zh-CN": "Corel CMX 矢量交换文件" }, extensions: [".cmx"] },
  ],
  workspaceAccess: "none",
} as const satisfies ViewerPluginManifest;

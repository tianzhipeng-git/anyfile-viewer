import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const minidumpManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "minidump",
  name: { en: "Crash dump (minidump) viewer", "zh-CN": "崩溃转储（Minidump）查看器" },
  formats: [{
    name: { en: "Minidump crash dump", "zh-CN": "Minidump 崩溃转储" },
    extensions: [".dmp", ".mdmp"],
    mimeTypes: ["application/x-minidump", "application/octet-stream"],
  }],
  workspaceAccess: "none",
} as const satisfies ViewerPluginManifest;

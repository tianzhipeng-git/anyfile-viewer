import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const mboxManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "mbox-archive",
  name: { en: "Mailbox archive viewer", "zh-CN": "邮箱归档查看器" },
  formats: [{
    name: { en: "Mbox mailbox", "zh-CN": "Mbox 邮箱归档" },
    extensions: [".mbox"],
    mimeTypes: ["application/mbox", "text/plain"],
  }],
  workspaceAccess: "none",
} as const satisfies ViewerPluginManifest;

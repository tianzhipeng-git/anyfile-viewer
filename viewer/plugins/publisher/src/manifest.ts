import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const publisherManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "microsoft-publisher",
  name: { en: "Microsoft Publisher viewer", "zh-CN": "Microsoft Publisher 查看器" },
  formats: [
    { name: { en: "Microsoft Publisher publication", "zh-CN": "Microsoft Publisher 出版物" }, extensions: [".pub"] },
  ],
  workspaceAccess: "none",
} as const satisfies ViewerPluginManifest;

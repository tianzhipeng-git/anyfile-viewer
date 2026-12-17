import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const ofxStatementManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "ofx-statement",
  name: { en: "OFX statement viewer", "zh-CN": "OFX 对账单查看器" },
  formats: [
    {
      name: { en: "OFX financial statement", "zh-CN": "OFX 财务对账单" },
      extensions: [".ofx", ".qfx", ".qbo"],
      mimeTypes: ["application/x-ofx", "application/vnd.intu.qfx", "application/vnd.intu.qbo"],
    },
  ],
  workspaceAccess: "none",
} as const satisfies ViewerPluginManifest;

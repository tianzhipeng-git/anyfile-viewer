import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const pickleInspectorManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "pickle-inspector",
  name: { en: "Python pickle inspector", "zh-CN": "Python pickle 检查器" },
  formats: [{
    name: { en: "Python pickle / PyTorch checkpoint", "zh-CN": "Python pickle / PyTorch 检查点" },
    extensions: [".pkl", ".pickle", ".pt", ".pth"],
    mimeTypes: ["application/python-pickle", "application/x-python-serialize", "application/octet-stream"],
  }],
  workspaceAccess: "none",
} as const satisfies ViewerPluginManifest;

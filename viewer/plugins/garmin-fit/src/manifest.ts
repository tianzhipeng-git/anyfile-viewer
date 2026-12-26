import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const garminFitManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "garmin-fit",
  name: { en: "Garmin FIT activity viewer", "zh-CN": "Garmin FIT 运动记录查看器" },
  formats: [{
    name: { en: "FIT activity", "zh-CN": "FIT 运动记录" },
    extensions: [".fit"],
    mimeTypes: ["application/vnd.garmin.fit", "application/octet-stream"],
  }],
  workspaceAccess: "none",
} as const satisfies ViewerPluginManifest;

import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const largeLogManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "large-log-stream",
  name: { en: "Large log & structured text viewer", "zh-CN": "超大日志与结构化文本查看器" },
  formats: [
    {
      name: { en: "Log file", "zh-CN": "日志文件" },
      extensions: [".log", ".syslog", ".err", ".trace"],
      mimeTypes: ["text/plain", "text/x-log"],
    },
    {
      name: { en: "JSON Lines", "zh-CN": "JSON Lines 结构化日志" },
      extensions: [".jsonl", ".ndjson", ".ldjson"],
      mimeTypes: ["application/jsonl", "application/x-ndjson"],
    },
    {
      name: { en: "Large delimited & plain text", "zh-CN": "大体积分隔文本与纯文本" },
      extensions: [".csv", ".tsv", ".txt"],
      mimeTypes: ["text/csv", "text/tab-separated-values", "text/plain"],
    },
  ],
  workspaceAccess: "none",
} as const satisfies ViewerPluginManifest;

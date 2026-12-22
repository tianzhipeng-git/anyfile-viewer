import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const subtitleManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "subtitle-viewer",
  name: { en: "Subtitle and lyrics viewer", "zh-CN": "字幕与歌词查看器" },
  formats: [
    {
      name: { en: "SubRip subtitles", "zh-CN": "SubRip 字幕" },
      extensions: [".srt"],
      mimeTypes: ["application/x-subrip", "text/srt"],
    },
    {
      name: { en: "WebVTT captions", "zh-CN": "WebVTT 字幕" },
      extensions: [".vtt"],
      mimeTypes: ["text/vtt"],
    },
    {
      name: { en: "SubStation Alpha subtitles", "zh-CN": "SubStation Alpha 字幕" },
      extensions: [".ass", ".ssa"],
      mimeTypes: ["text/x-ssa", "text/x-ass"],
    },
    {
      name: { en: "YouTube SubViewer subtitles", "zh-CN": "YouTube SBV 字幕" },
      extensions: [".sbv"],
      mimeTypes: ["text/plain"],
    },
    {
      name: { en: "MicroDVD / SubViewer subtitles", "zh-CN": "MicroDVD / SubViewer 字幕" },
      extensions: [".sub"],
      mimeTypes: ["text/plain"],
    },
    {
      name: { en: "Synchronized lyrics", "zh-CN": "LRC 同步歌词" },
      extensions: [".lrc"],
      mimeTypes: ["text/plain"],
    },
    {
      name: { en: "Timed Text Markup Language", "zh-CN": "TTML 字幕" },
      extensions: [".ttml", ".dfxp"],
      mimeTypes: ["application/ttml+xml"],
    },
  ],
  workspaceAccess: "none",
} as const satisfies ViewerPluginManifest;

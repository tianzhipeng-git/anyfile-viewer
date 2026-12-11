import { defineFormat } from "./define-format";

export const wmvFormat = defineFormat(
  "wmv",
  "images-video",
  4,
  { name: "Windows Media video", title: "Play WMV Videos Online", description: "Watch supported WMV and ASF videos in your browser with playback controls.", introduction: "WMV and ASF use the ASF container, which most browsers cannot play natively. Anyfile checks the video and audio streams on this device and plays verified recordings locally.", canShow: ["WMV2 video with a WMA2 audio track", "Duration, seeking and volume controls"], limitations: ["Encrypted, multi-video or multi-audio streams are rejected", "Only the declared WMV2 + WMA2 combination is supported"], faq: [{ question: "Can I play a protected WMV file?", answer: "No. Encrypted Windows Media files are rejected." }] },
  { name: "Windows Media 视频", title: "在线播放 WMV 视频", description: "在浏览器中观看受支持的 WMV 与 ASF 视频，并控制播放。", introduction: "WMV 与 ASF 使用 ASF 容器，多数浏览器无法原生播放。Anyfile 在当前设备检查视频与音频流，并在本地播放已验证的录像。", canShow: ["WMV2 视频与 WMA2 音轨", "时长、定位与音量控制"], limitations: ["加密、多视频轨或多音轨的流会被拒绝", "仅支持已声明的 WMV2 + WMA2 组合"], faq: [{ question: "可以播放受保护的 WMV 文件吗？", answer: "不能。加密的 Windows Media 文件会被拒绝。" }] },
  {},
  undefined,
  ["asf"],
);

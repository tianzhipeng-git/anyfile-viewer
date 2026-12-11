import { defineFormat } from "./define-format";

export const wmaFormat = defineFormat(
  "wma",
  "images-video",
  4,
  { name: "Windows Media audio", title: "Play WMA Audio Online", description: "Listen to supported WMA recordings in your browser without extra software.", introduction: "WMA is usually stored inside an ASF container, which most browsers cannot play natively. Anyfile confirms the file holds audio only, then plays the verified WMA audio locally.", canShow: ["Audio-only WMA v1 and v2 in an ASF container", "Duration, seeking and volume controls"], limitations: ["Files that also contain a video program are rejected", "Mono or stereo only at 8–96 kHz"], faq: [{ question: "Can I play a WMA file that includes video?", answer: "This audio page only handles audio-only files; use the video viewer for ASF recordings that contain a video program." }] },
  { name: "Windows Media 音频", title: "在线播放 WMA 音频", description: "无需额外软件，即可在浏览器中收听受支持的 WMA 录音。", introduction: "WMA 通常保存在 ASF 容器中，多数浏览器无法原生播放。Anyfile 先确认文件仅含音频，再在本地播放已验证的 WMA 音频。", canShow: ["ASF 容器中纯音频的 WMA v1 与 v2", "时长、定位与音量控制"], limitations: ["同时包含视频节目的文件会被拒绝", "仅支持单声道或双声道、8–96 kHz"], faq: [{ question: "可以播放包含视频的 WMA 文件吗？", answer: "本音频页只处理纯音频文件；含视频节目的 ASF 录像请使用视频查看器。" }] },
);

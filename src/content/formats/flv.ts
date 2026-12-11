import { defineFormat } from "./define-format";

export const flvFormat = defineFormat(
  "flv",
  "images-video",
  4,
  { name: "Flash video", title: "Play FLV Videos Online", description: "Watch supported Flash (FLV) videos in your browser without a plugin.", introduction: "FLV is an older Flash-era container that browsers no longer play directly. Anyfile reads the video dimensions and codec from the file header on this device and plays verified FLV files locally.", canShow: ["Sorenson H.263 or AVC video with MP3 or AAC audio", "Duration, seeking and volume controls"], limitations: ["The file must carry width and height metadata", "VP6 video and files without metadata are rejected"], faq: [{ question: "Is Flash Player required to watch FLV files?", answer: "No. Anyfile decodes supported FLV videos directly in your browser without any plugin." }] },
  { name: "Flash 视频", title: "在线播放 FLV 视频", description: "无需插件，即可在浏览器中观看受支持的 Flash（FLV）视频。", introduction: "FLV 是浏览器已无法直接播放的早期 Flash 容器。Anyfile 在当前设备从文件头读取视频尺寸与 codec，并在本地播放已验证的 FLV 文件。", canShow: ["Sorenson H.263 或 AVC 视频与 MP3 或 AAC 音频", "时长、定位与音量控制"], limitations: ["文件需带有宽高元数据", "VP6 视频与缺少元数据的文件会被拒绝"], faq: [{ question: "观看 FLV 需要 Flash Player 吗？", answer: "不需要。Anyfile 直接在浏览器中解码受支持的 FLV 视频，无需任何插件。" }] },
);

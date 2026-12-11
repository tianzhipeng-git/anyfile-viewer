import { defineFormat } from "./define-format";

export const aviFormat = defineFormat(
  "avi",
  "images-video",
  4,
  { name: "AVI video", title: "Play AVI Videos Online", description: "Watch supported AVI videos in your browser with playback and seeking controls.", introduction: "AVI is a RIFF container that most browsers cannot play on their own. Anyfile checks the video and audio tracks on this device and plays verified AVI files locally.", canShow: ["MPEG-4 Part 2 video with a single MP3 audio track", "Duration, seeking and volume controls"], limitations: ["Requires an AVI index and one primary video track", "Other codec combinations are not declared"], faq: [{ question: "Does Anyfile convert AVI files on a server?", answer: "No. The file stays on your device and is decoded in this browser tab." }] },
  { name: "AVI 视频", title: "在线播放 AVI 视频", description: "在浏览器中观看受支持的 AVI 视频，并控制播放与跳转。", introduction: "AVI 是多数浏览器无法自行播放的 RIFF 容器。Anyfile 在当前设备检查视频与音轨，并在本地播放已验证的 AVI 文件。", canShow: ["MPEG-4 Part 2 视频与单条 MP3 音轨", "时长、定位与音量控制"], limitations: ["需要 AVI 索引且只有一条主视频轨", "不声明其他 codec 组合"], faq: [{ question: "Anyfile 会在服务器转换 AVI 吗？", answer: "不会。文件保留在当前设备，并在浏览器标签页中解码。" }] },
);

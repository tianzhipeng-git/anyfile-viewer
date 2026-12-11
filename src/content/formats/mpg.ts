import { defineFormat } from "./define-format";

export const mpgFormat = defineFormat(
  "mpg",
  "images-video",
  4,
  { name: "MPEG program stream", title: "Play MPG and MPEG Videos Online", description: "Watch supported MPG, MPEG and VOB videos in your browser with playback controls.", introduction: "MPG, MPEG and VOB usually hold an MPEG program stream that browsers cannot play directly. Anyfile locates the video and audio in the stream on this device and plays verified files locally.", canShow: ["MPEG-2 video with a single AC-3 or MP2 audio track", "Duration, seeking and volume controls"], limitations: ["MPEG-1 video and extra private streams are not declared", "Only the first 128 KiB is inspected to identify the stream"], faq: [{ question: "Does Anyfile upload MPG files to convert them?", answer: "No. Parsing and playback happen in this browser tab on your device." }] },
  { name: "MPEG 节目流视频", title: "在线播放 MPG 与 MPEG 视频", description: "在浏览器中观看受支持的 MPG、MPEG 与 VOB 视频，并控制播放。", introduction: "MPG、MPEG 与 VOB 通常保存浏览器无法直接播放的 MPEG 节目流。Anyfile 在当前设备定位流中的视频与音频，并在本地播放已验证的文件。", canShow: ["MPEG-2 视频与单条 AC-3 或 MP2 音轨", "时长、定位与音量控制"], limitations: ["不声明 MPEG-1 视频与额外私有流", "仅检查前 128 KiB 以识别流类型"], faq: [{ question: "Anyfile 会上传 MPG 文件进行转换吗？", answer: "不会。解析与播放都在当前设备的浏览器标签页完成。" }] },
  {},
  undefined,
  ["mpeg", "vob"],
);

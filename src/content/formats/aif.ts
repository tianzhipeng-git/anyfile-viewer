import { defineFormat } from "./define-format";

export const aifFormat = defineFormat(
  "aif",
  "images-video",
  4,
  { name: "AIFF audio", title: "Play AIFF and AIFC Audio Online", description: "Listen to supported AIFF and AIFC audio recordings in your browser.", introduction: "AIFF and AIFC store PCM audio in an IFF container, often in big-endian byte order. Anyfile checks the sample format on this device and plays the verified audio locally without uploading it.", canShow: ["16-bit and 24-bit AIFF and 32-bit float AIFC audio", "Duration, seeking and volume controls"], limitations: ["Mono or stereo only at 8–96 kHz", "Other bit depths and compressed AIFC variants are not declared"], faq: [{ question: "Are AIFF files sent to a server for playback?", answer: "No. The audio stays on your device and is decoded in this browser tab." }] },
  { name: "AIFF 音频", title: "在线播放 AIFF 与 AIFC 音频", description: "在浏览器中收听受支持的 AIFF 与 AIFC 音频录音。", introduction: "AIFF 与 AIFC 在 IFF 容器中保存 PCM 音频，通常使用大端字节序。Anyfile 在当前设备检查采样格式，并在本地播放已验证的音频，不上传文件。", canShow: ["16-bit 与 24-bit AIFF 及 32-bit 浮点 AIFC 音频", "时长、定位与音量控制"], limitations: ["仅支持单声道或双声道、8–96 kHz", "不声明其他位深与压缩 AIFC 变体"], faq: [{ question: "AIFF 会发送到服务器播放吗？", answer: "不会。音频保留在当前设备，并在浏览器标签页中解码。" }] },
  {},
  undefined,
  ["aiff", "aifc"],
);

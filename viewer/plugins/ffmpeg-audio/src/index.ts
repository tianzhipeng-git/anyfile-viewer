import { ViewerError, selectMessages, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { openFfmpeg } from "@anyfile/ffmpeg-playback";
import { inspectAudio } from "./probe";
import { ffmpegAudioManifest } from "./manifest";
export const ffmpegAudioViewer: FileViewerPlugin = {
  manifest: ffmpegAudioManifest,
  async open(context) {
    const expected = await inspectAudio(context);
    if (!expected) throw new ViewerError("invalid-file", selectMessages(context.locale, { en: "Unsupported FFmpeg audio file.", "zh-CN": "不支持的 FFmpeg 音频文件。" }));
    const controller = await openFfmpeg(context, false, info => !info.video && info.audio && info.audioCodec === expected.codec && info.channels === expected.channels && info.sampleRate === expected.sampleRate);
    if (!context.signal.aborted) context.reportPreview?.({ outcome: "success", kind: "static" });
    return controller;
  },
};

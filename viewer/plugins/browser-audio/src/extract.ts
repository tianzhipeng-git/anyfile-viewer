import { createMediaExtractor, extractWithMediabunny } from "@anyfile/media-extract";

export const browserAudioExtractor = createMediaExtractor({
  pluginId: "browser-audio",
  extract: ({ source, signal }) =>
    extractWithMediabunny(source, signal, ["mp3", "wave", "mp4", "ogg", "webm", "flac", "adts"], "browser-audio"),
});

export default browserAudioExtractor;

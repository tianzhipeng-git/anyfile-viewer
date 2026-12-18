import { createMediaExtractor, extractWithMediabunny } from "@anyfile/media-extract";

export const nonNativeAudioExtractor = createMediaExtractor({
  pluginId: "non-native-audio",
  extract: ({ source, signal }) =>
    extractWithMediabunny(source, signal, ["matroska", "wave"], "non-native-audio"),
});

export default nonNativeAudioExtractor;

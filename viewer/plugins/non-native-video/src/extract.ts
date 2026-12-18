import { createMediaExtractor, extractWithMediabunny } from "@anyfile/media-extract";

export const nonNativeVideoExtractor = createMediaExtractor({
  pluginId: "non-native-video",
  extract: ({ source, signal }) =>
    extractWithMediabunny(source, signal, ["matroska", "mpegTs", "qtff", "ogg"], "non-native-video"),
});

export default nonNativeVideoExtractor;

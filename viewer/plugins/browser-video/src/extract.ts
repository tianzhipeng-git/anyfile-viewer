import { createMediaExtractor, extractWithMediabunny } from "@anyfile/media-extract";

export const browserVideoExtractor = createMediaExtractor({
  pluginId: "browser-video",
  extract: ({ source, signal }) =>
    extractWithMediabunny(source, signal, ["mp4", "qtff", "webm"], "browser-video"),
});

export default browserVideoExtractor;

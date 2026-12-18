import { AgentError } from "@anyfile/viewer-protocol";
import {
  createMediaExtractor,
  extractAsf,
  extractAvi,
  extractFlv,
  extractMpegPs,
} from "@anyfile/media-extract";

export const ffmpegVideoExtractor = createMediaExtractor({
  pluginId: "ffmpeg-video",
  async extract({ source, signal }) {
    const avi = await extractAvi(source, signal);
    if (avi) return avi;
    const ps = await extractMpegPs(source, signal);
    if (ps) return ps;
    const asf = await extractAsf(source, signal);
    if (asf) return asf;
    const flv = await extractFlv(source, signal);
    if (flv) return flv;
    throw new AgentError("invalid-file", "File is not a valid AVI, MPEG-PS/VOB, ASF/WMV, or FLV video file.", {
      pluginId: "ffmpeg-video",
    });
  },
});

export default ffmpegVideoExtractor;

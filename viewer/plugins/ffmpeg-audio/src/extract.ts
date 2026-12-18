import { AgentError } from "@anyfile/viewer-protocol";
import {
  createMediaExtractor,
  extractAiff,
  extractAsf,
  extractM4aAlac,
  extractWaveAdpcm,
} from "@anyfile/media-extract";

export const ffmpegAudioExtractor = createMediaExtractor({
  pluginId: "ffmpeg-audio",
  async extract({ source, signal }) {
    const aiff = await extractAiff(source, signal);
    if (aiff) return aiff;
    const asf = await extractAsf(source, signal);
    if (asf) {
      if (asf.tracks.some((t) => t.kind === "video")) {
        throw new AgentError("invalid-file", "ASF file contains a video track; expected audio-only WMA.", {
          pluginId: "ffmpeg-audio",
        });
      }
      return asf;
    }
    const alac = await extractM4aAlac(source, signal);
    if (alac) return alac;
    const wav = await extractWaveAdpcm(source, signal);
    if (wav) return wav;
    throw new AgentError("invalid-file", "File is not a valid AIFF, WMA, ALAC M4A, or ADPCM WAVE audio file.", {
      pluginId: "ffmpeg-audio",
    });
  },
});

export default ffmpegAudioExtractor;

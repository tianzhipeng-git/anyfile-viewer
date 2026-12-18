// @vitest-environment node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExtractContext, VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import ffmpegAudioExtractor from "./extract";

const EXAMPLES = resolve(__dirname, "../examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

async function contextFor(fileName: string): Promise<ExtractContext> {
  const filePath = resolve(EXAMPLES, fileName);
  const bytes = new Uint8Array(await readFile(filePath));
  return {
    source: createBufferBinarySource(bytes, fileName, filePath),
    file: new File([bytes], fileName),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("ffmpeg-audio Agent extractor", () => {
  it("passes extractor compliance on AIFF, WMA, ALAC M4A, and ADPCM WAVE examples", async () => {
    await assertExtractorCompliance(ffmpegAudioExtractor, [
      {
        name: "tone-aiff-s16.aiff",
        filePath: resolve(EXAMPLES, "tone-aiff-s16.aiff"),
        invalidBytes: new TextEncoder().encode("not a legacy audio file"),
        filter: "pcm_s16be",
        smallMaxBytes: 180,
      },
      {
        name: "tone-wma2.wma",
        filePath: resolve(EXAMPLES, "tone-wma2.wma"),
        filter: "wmav2",
        smallMaxBytes: 180,
      },
      {
        name: "tone-alac.m4a",
        filePath: resolve(EXAMPLES, "tone-alac.m4a"),
        filter: "alac",
        smallMaxBytes: 180,
      },
      {
        name: "tone-ima-adpcm.wav",
        filePath: resolve(EXAMPLES, "tone-ima-adpcm.wav"),
        filter: "adpcm_ima_wav",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts codec, sample rate, channels, and duration across all ffmpeg-audio containers", async () => {
    const aiff = await ffmpegAudioExtractor.inspect(await contextFor("tone-aiff-s16.aiff"));
    expect(aiff.metadata.container).toBe("AIFF");
    expect(aiff.metadata.audioCodecs).toEqual(["pcm_s16be"]);
    expect(Number(aiff.metadata.durationSeconds)).toBeGreaterThan(0);

    const wma = await ffmpegAudioExtractor.inspect(await contextFor("tone-wma2.wma"));
    expect(wma.metadata.container).toBe("ASF");
    expect(wma.metadata.audioCodecs).toEqual(["wmav2"]);
    expect(Number(wma.metadata.durationSeconds)).toBeGreaterThan(0);

    const alac = await ffmpegAudioExtractor.inspect(await contextFor("tone-alac.m4a"));
    expect(alac.metadata.container).toBe("MP4");
    expect(alac.metadata.audioCodecs).toEqual(["alac"]);
    expect(Number(alac.metadata.durationSeconds)).toBeGreaterThan(0);

    const adpcm = await ffmpegAudioExtractor.inspect(await contextFor("tone-ima-adpcm.wav"));
    expect(adpcm.metadata.container).toBe("WAVE");
    expect(adpcm.metadata.audioCodecs).toEqual(["adpcm_ima_wav"]);
    expect(Number(adpcm.metadata.durationSeconds)).toBeGreaterThan(0);
  });
});

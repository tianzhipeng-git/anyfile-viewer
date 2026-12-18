// @vitest-environment node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExtractContext, VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import nonNativeAudioExtractor from "./extract";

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

describe("non-native-audio Agent extractor", () => {
  it("passes extractor compliance on MKA and A-law/u-law WAVE examples", async () => {
    await assertExtractorCompliance(nonNativeAudioExtractor, [
      {
        name: "mka-opus.mka",
        filePath: resolve(EXAMPLES, "mka-opus.mka"),
        invalidBytes: new TextEncoder().encode("not matroska audio"),
        filter: "opus",
        smallMaxBytes: 180,
      },
      {
        name: "mka-flac.mka",
        filePath: resolve(EXAMPLES, "mka-flac.mka"),
        filter: "flac",
        smallMaxBytes: 180,
      },
      {
        name: "wave-alaw.wav",
        filePath: resolve(EXAMPLES, "wave-alaw.wav"),
        filter: "alaw",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts Matroska audio and A-law WAVE metadata", async () => {
    const mka = await nonNativeAudioExtractor.inspect(await contextFor("mka-opus.mka"));
    expect(mka.metadata.container).toBe("Matroska");
    expect(mka.metadata.audioCodecs).toEqual(["opus"]);
    expect(mka.metadata.channels).toBe(2);
    expect(mka.metadata.sampleRate).toBe(48000);

    const wav = await nonNativeAudioExtractor.inspect(await contextFor("wave-alaw.wav"));
    expect(wav.metadata.container).toBe("WAVE");
    expect(wav.metadata.audioCodecs).toEqual(["alaw"]);
    expect(wav.metadata.channels).toBe(1);
    expect(wav.metadata.sampleRate).toBe(8000);
  });
});

// @vitest-environment node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExtractContext, VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import browserAudioExtractor from "./extract";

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

describe("browser-audio Agent extractor", () => {
  it("passes extractor compliance on real audio examples", async () => {
    await assertExtractorCompliance(browserAudioExtractor, [
      {
        name: "mp3-id3-apic.mp3",
        filePath: resolve(EXAMPLES, "mp3-id3-apic.mp3"),
        invalidBytes: new TextEncoder().encode("not an audio file"),
        filter: "mp3",
        smallMaxBytes: 180,
      },
      {
        name: "flac-picture.flac",
        filePath: resolve(EXAMPLES, "flac-picture.flac"),
        filter: "flac",
        smallMaxBytes: 180,
      },
      {
        name: "wave-s16le.wav",
        filePath: resolve(EXAMPLES, "wave-s16le.wav"),
        filter: "WAVE",
        smallMaxBytes: 180,
      },
      {
        name: "m4a-aac-lc.m4a",
        filePath: resolve(EXAMPLES, "m4a-aac-lc.m4a"),
        filter: "aac",
        smallMaxBytes: 180,
      },
      {
        name: "ogg-opus.opus",
        filePath: resolve(EXAMPLES, "ogg-opus.opus"),
        filter: "opus",
        smallMaxBytes: 180,
      },
      {
        name: "adts-aac-lc.aac",
        filePath: resolve(EXAMPLES, "adts-aac-lc.aac"),
        filter: "aac",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts duration, codec, channels, sampleRate, and embedded cover attachment metadata", async () => {
    const mp3Ctx = await contextFor("mp3-id3-apic.mp3");
    const mp3 = await browserAudioExtractor.inspect(mp3Ctx);
    expect(mp3.metadata.container).toBe("MP3");
    expect(mp3.metadata.audioTrackCount).toBe(1);
    expect(mp3.metadata.audioCodecs).toEqual(["mp3"]);
    expect(mp3.metadata.channels).toBe(2);
    expect(mp3.metadata.sampleRate).toBe(48000);
    expect(mp3.metadata.attachmentCount).toBeGreaterThanOrEqual(1);
    expect(Number(mp3.metadata.durationSeconds)).toBeGreaterThan(2.5);
    expect(mp3.targets.map((t) => t.id)).toEqual(expect.arrayContaining(["summary", "tracks", "tags"]));

    const tracks = await browserAudioExtractor.read(mp3Ctx, { target: "tracks", maxBytes: 4096 });
    expect(tracks.content).toContain("mp3");
    expect(tracks.content).toContain("48000 Hz");

    const tags = await browserAudioExtractor.read(mp3Ctx, { target: "tags", maxBytes: 4096 });
    expect(tags.content).toContain("cover");
  });
});

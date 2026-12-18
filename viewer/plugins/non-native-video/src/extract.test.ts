// @vitest-environment node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExtractContext, VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import nonNativeVideoExtractor from "./extract";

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

describe("non-native-video Agent extractor", () => {
  it("passes extractor compliance on MKV, MPEG-TS, QuickTime, and Ogg Theora examples", async () => {
    await assertExtractorCompliance(nonNativeVideoExtractor, [
      {
        name: "mkv-avc-aac.mkv",
        filePath: resolve(EXAMPLES, "mkv-avc-aac.mkv"),
        invalidBytes: new TextEncoder().encode("not a matroska file"),
        filter: "Matroska",
        smallMaxBytes: 180,
      },
      {
        name: "mkv-avc-aac-subtitles.mkv",
        filePath: resolve(EXAMPLES, "mkv-avc-aac-subtitles.mkv"),
        targetId: "subtitle:1",
        filter: "AnyFile",
        smallMaxBytes: 180,
      },
      {
        name: "ts-avc-aac.ts.fixture",
        filePath: resolve(EXAMPLES, "ts-avc-aac.ts.fixture"),
        filter: "MPEG-TS",
        smallMaxBytes: 180,
      },
      {
        name: "ogv-theora-vorbis.ogv",
        filePath: resolve(EXAMPLES, "ogv-theora-vorbis.ogv"),
        filter: "theora",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts Matroska SRT and ASS subtitle tracks with cleaned ASS dialogue text", async () => {
    const ctx = await contextFor("mkv-avc-aac-subtitles.mkv");
    const inspected = await nonNativeVideoExtractor.inspect(ctx);

    expect(inspected.metadata.container).toBe("Matroska");
    expect(inspected.metadata.videoTrackCount).toBe(1);
    expect(inspected.metadata.audioTrackCount).toBe(1);
    expect(inspected.metadata.subtitleTrackCount).toBe(2);
    expect(inspected.metadata.textSubtitleTrackCount).toBe(2);
    expect(inspected.metadata.subtitleCodecs).toEqual(["S_TEXT/UTF8", "S_TEXT/ASS"]);
    expect(inspected.metadata.title).toBe("Subtitle Demo MKV");
    expect(inspected.targets.map((t) => t.id)).toEqual(
      expect.arrayContaining(["summary", "tracks", "tags", "subtitle:1", "subtitle:2"]),
    );

    const sub1 = await nonNativeVideoExtractor.read(ctx, { target: "subtitle:1", maxBytes: 4096 });
    expect(sub1.content).toContain("Hello from AnyFile subtitle track.");
    expect(sub1.content).toContain("Second cue line for pagination.");
    expect(sub1.content).toContain("00:00:00.200 --> 00:00:01.100");

    const sub2 = await nonNativeVideoExtractor.read(ctx, { target: "subtitle:2", maxBytes: 4096 });
    expect(sub2.content).toContain("你好 / 第二行字幕");
    expect(sub2.content).toContain("测试完成");
    expect(sub2.content).not.toContain("{\\b1}");
  });

  it("augments Ogg Theora video track metadata alongside Vorbis audio", async () => {
    const ctx = await contextFor("ogv-theora-vorbis.ogv");
    const inspected = await nonNativeVideoExtractor.inspect(ctx);
    expect(inspected.metadata.container).toBe("Ogg");
    expect(inspected.metadata.videoCodecs).toEqual(["theora"]);
    expect(inspected.metadata.audioCodecs).toEqual(["vorbis"]);
    expect(Number(inspected.metadata.width)).toBeGreaterThan(0);
    expect(Number(inspected.metadata.height)).toBeGreaterThan(0);
  });
});

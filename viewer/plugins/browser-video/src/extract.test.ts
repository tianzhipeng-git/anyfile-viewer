// @vitest-environment node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExtractContext, VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import browserVideoExtractor from "./extract";

const EXAMPLES = resolve(__dirname, "../examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

async function contextFor(fileName: string, name = fileName): Promise<ExtractContext> {
  const filePath = resolve(EXAMPLES, fileName);
  const bytes = new Uint8Array(await readFile(filePath));
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("browser-video Agent extractor", () => {
  it("passes extractor compliance on real MP4, MOV, 3GP, and WebM examples", async () => {
    await assertExtractorCompliance(browserVideoExtractor, [
      {
        name: "mp4-avc-aac-faststart.mp4",
        filePath: resolve(EXAMPLES, "mp4-avc-aac-faststart.mp4"),
        invalidBytes: new TextEncoder().encode("not a video file"),
        filter: "avc",
        smallMaxBytes: 180,
      },
      {
        name: "mp4-avc-aac-subtitles.mp4",
        filePath: resolve(EXAMPLES, "mp4-avc-aac-subtitles.mp4"),
        targetId: "subtitle:1",
        filter: "AnyFile",
        smallMaxBytes: 180,
      },
      {
        name: "mov-avc-aac.mov",
        filePath: resolve(EXAMPLES, "mov-avc-aac.mov"),
        filter: "QuickTime",
        smallMaxBytes: 180,
      },
      {
        name: "3gp-avc-aac.3gp",
        filePath: resolve(EXAMPLES, "3gp-avc-aac.3gp"),
        filter: "3GPP",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts MP4 embedded tx3g subtitles, track metadata, and tags", async () => {
    const ctx = await contextFor("mp4-avc-aac-subtitles.mp4");
    const inspected = await browserVideoExtractor.inspect(ctx);

    expect(inspected.metadata.container).toBe("MP4");
    expect(inspected.metadata.videoTrackCount).toBe(1);
    expect(inspected.metadata.audioTrackCount).toBe(1);
    expect(inspected.metadata.subtitleTrackCount).toBe(1);
    expect(inspected.metadata.textSubtitleTrackCount).toBe(1);
    expect(inspected.metadata.subtitleCodecs).toEqual(["tx3g"]);
    expect(inspected.metadata.width).toBe(160);
    expect(inspected.metadata.height).toBe(90);
    expect(inspected.metadata.title).toBe("Subtitle Demo MP4");
    expect(inspected.targets.map((t) => t.id)).toEqual(
      expect.arrayContaining(["summary", "tracks", "tags", "subtitle:1"]),
    );

    const sub = await browserVideoExtractor.read(ctx, { target: "subtitle:1", maxBytes: 4096 });
    expect(sub.content).toContain("Hello from AnyFile subtitle track.");
    expect(sub.content).toContain("Second cue line for pagination.");
    expect(sub.content).toContain("00:00:00.200 --> 00:00:01.100");

    const tracks = await browserVideoExtractor.read(ctx, { target: "tracks", maxBytes: 4096 });
    expect(tracks.content).toContain("| subtitle | tx3g | eng |");
  });

  it("extracts MP4 content named .lrf by container sniffing", async () => {
    const ctx = await contextFor("mp4-avc-aac-faststart.mp4", "DJI_0001.LRF");
    const inspected = await browserVideoExtractor.inspect(ctx);

    expect(inspected.metadata.container).toBe("MP4");
    expect(inspected.metadata.videoTrackCount).toBe(1);
    expect(inspected.metadata.audioTrackCount).toBe(1);
  });
});

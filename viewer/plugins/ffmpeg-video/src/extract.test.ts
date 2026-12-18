// @vitest-environment node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExtractContext, VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import ffmpegVideoExtractor from "./extract";

const EXAMPLES = resolve(__dirname, "../examples");
const TOOL_EXAMPLES = resolve(__dirname, "../../../../tools/ffmpeg-playback-build/examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

async function contextFor(filePath: string, name: string): Promise<ExtractContext> {
  const bytes = new Uint8Array(await readFile(filePath));
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("ffmpeg-video Agent extractor", () => {
  it("passes extractor compliance on real FLV, AVI, MPEG-PS, and WMV examples", async () => {
    await assertExtractorCompliance(ffmpegVideoExtractor, [
      {
        name: "sample.flv",
        filePath: resolve(EXAMPLES, "sample.flv"),
        invalidBytes: new TextEncoder().encode("not a legacy video file"),
        filter: "FLV",
        smallMaxBytes: 180,
      },
      {
        name: "avi-mpeg4-mp3.avi",
        filePath: resolve(TOOL_EXAMPLES, "avi-mpeg4-mp3.avi"),
        filter: "AVI",
        smallMaxBytes: 180,
      },
      {
        name: "ps-mpeg2-ac3.vob",
        filePath: resolve(TOOL_EXAMPLES, "ps-mpeg2-ac3.vob"),
        filter: "mpeg2video",
        smallMaxBytes: 180,
      },
      {
        name: "asf-wmv2-wma2.wmv",
        filePath: resolve(TOOL_EXAMPLES, "asf-wmv2-wma2.wmv"),
        filter: "wmv2",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts container metadata, video/audio codecs, dimensions, and duration", async () => {
    const flv = await ffmpegVideoExtractor.inspect(await contextFor(resolve(EXAMPLES, "sample.flv"), "sample.flv"));
    expect(flv.metadata.container).toBe("FLV");
    expect(flv.metadata.videoTrackCount).toBe(1);
    expect(Number(flv.metadata.width)).toBeGreaterThan(0);
    expect(Number(flv.metadata.durationSeconds)).toBeGreaterThan(0);

    const avi = await ffmpegVideoExtractor.inspect(
      await contextFor(resolve(TOOL_EXAMPLES, "avi-mpeg4-mp3.avi"), "avi-mpeg4-mp3.avi"),
    );
    expect(avi.metadata.container).toBe("AVI");
    expect(avi.metadata.videoTrackCount).toBe(1);
    expect(avi.metadata.audioCodecs).toEqual(["mp3"]);
    expect(Number(avi.metadata.durationSeconds)).toBeGreaterThan(0);

    const vob = await ffmpegVideoExtractor.inspect(
      await contextFor(resolve(TOOL_EXAMPLES, "ps-mpeg2-ac3.vob"), "ps-mpeg2-ac3.vob"),
    );
    expect(vob.metadata.container).toBe("MPEG-PS");
    expect(vob.metadata.videoCodecs).toEqual(["mpeg2video"]);
    expect(vob.metadata.audioCodecs).toEqual(["ac3"]);

    const wmv = await ffmpegVideoExtractor.inspect(
      await contextFor(resolve(TOOL_EXAMPLES, "asf-wmv2-wma2.wmv"), "asf-wmv2-wma2.wmv"),
    );
    expect(wmv.metadata.container).toBe("ASF");
    expect(wmv.metadata.videoCodecs).toEqual(["wmv2"]);
    expect(wmv.metadata.audioCodecs).toEqual(["wmav2"]);
    expect(Number(wmv.metadata.durationSeconds)).toBeGreaterThan(0);
  });
});

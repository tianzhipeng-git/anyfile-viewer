import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { ffmpegVideoViewer } from "./index";
import { inspectVideo, probeFfmpegVideo } from "./probe";

function example(name: string) {
  return new File([readFileSync(join(__dirname, "../examples", name))], name);
}

describe("ffmpeg-video real samples", () => {
  it("recognizes the real AVC/AAC Flash Video sample", async () => {
    const file = example("sample.flv");
    await expect(
      probeFfmpegVideo({ file, signal: new AbortController().signal }),
    ).resolves.toBe(3);
    await expect(
      inspectVideo({ file, signal: new AbortController().signal }),
    ).resolves.toMatchObject({ container: "flv", videoCodec: "h264", audioCodec: "aac" });
    expect(ffmpegVideoViewer.manifest.id).toBe("ffmpeg-video");
  });
});

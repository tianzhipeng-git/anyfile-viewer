// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };
const fixture = (name: string, extra: object = {}) => ({ name, filePath: resolve(EXAMPLES, name), ...extra });

function context(name: string): ExtractContext {
  const bytes = new Uint8Array(readFileSync(resolve(EXAMPLES, name)));
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([bytes], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("subtitle-viewer ./extract compliance", () => {
  it("passes full extractor compliance on real SRT, VTT, ASS, LRC and TTML fixtures", async () => {
    const invalidBytes = readFileSync(resolve(EXAMPLES, "disguised-vobsub.sub"));
    await assertExtractorCompliance(extractor, [
      fixture("sample.srt", { invalidBytes, filter: "formatting", smallMaxBytes: 120 }),
      fixture("sample.vtt", { invalidBytes, filter: "Bob", smallMaxBytes: 120 }),
      fixture("sample.ass", { invalidBytes, filter: "Narrator" }),
      fixture("sample.lrc", { invalidBytes, filter: "chorus" }),
      fixture("sample.ttml", { invalidBytes, filter: "duration" }),
    ]);
  });

  it("supports filtering cues and reading transcript/summary targets", async () => {
    const ctx = context("sample.vtt");

    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata.format).toBe("vtt");
    expect(inspected.metadata.cueCount).toBe(2);
    expect(inspected.targets.map((t) => t.id)).toEqual(["cues", "transcript", "summary"]);

    const filtered = await extractor.read(ctx, { target: "cues", filter: "Bob", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(filtered.filterApplied).toBe(true);
    expect(filtered.content).toContain("Bob");
    expect(filtered.content).not.toContain("Alice");

    const transcript = await extractor.read(ctx, { target: "transcript", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(transcript.contentType).toBe("text");
    expect(transcript.content).toContain("Alice: Hello from WebVTT!");

    const summary = await extractor.read(ctx, { target: "summary", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(summary.content).toContain("WebVTT");
  });
});

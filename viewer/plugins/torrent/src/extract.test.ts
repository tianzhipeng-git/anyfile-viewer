// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AgentError, DEFAULT_READ_MAX_BYTES, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import extractor from "./extract";
import { MAX_TORRENT_BYTES } from "./parse";

const SAMPLE = resolve(process.cwd(), "examples/sintel.torrent");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

describe("torrent ./extract", () => {
  it("passes extractor compliance on the real Sintel torrent", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "sintel.torrent",
        filePath: SAMPLE,
        invalidBytes: new TextEncoder().encode("not a torrent"),
        targetId: "files",
        unsupportedFilterTargetId: "summary",
        filter: "srt",
        smallMaxBytes: 160,
      },
    ]);
  });

  it("exposes metadata, file list and trackers", async () => {
    const bytes = new Uint8Array(readFileSync(SAMPLE));
    const context = {
      source: createBufferBinarySource(bytes, "sintel.torrent", SAMPLE),
      file: new File([bytes], "sintel.torrent"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    const inspected = await extractor.inspect(context);
    expect(inspected.metadata).toMatchObject({ name: "Sintel", fileCount: 11 });
    expect(inspected.metadata.infoHash).toMatch(/^[0-9a-f]{40}$/);

    const files = await extractor.read(context, { target: "files", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(files.content).toContain("| Sintel.mp4 |");
    const subtitles = await extractor.read(context, { target: "files", filter: ".srt", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(subtitles.content).not.toContain("Sintel.mp4");
    const trackers = await extractor.read(context, { target: "trackers", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(trackers.content).toMatch(/udp:\/\/|wss:\/\//);
  });

  it("rejects oversized torrents before reading with resource-limit", async () => {
    const slice = vi.fn();
    const oversized = { name: "huge.torrent", size: MAX_TORRENT_BYTES + 1, slice } as unknown as File;
    const context = {
      source: createBufferBinarySource(new Uint8Array(), "huge.torrent"),
      file: oversized,
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    await expect(extractor.inspect(context)).rejects.toMatchObject({
      code: "resource-limit",
      message: expect.stringContaining("16 MiB"),
    } satisfies Partial<AgentError>);
    await expect(
      extractor.read(context, { target: "summary", maxBytes: DEFAULT_READ_MAX_BYTES }),
    ).rejects.toMatchObject({
      code: "resource-limit",
      message: expect.stringContaining("16 MiB"),
    } satisfies Partial<AgentError>);
    expect(slice).not.toHaveBeenCalled();
  });
});

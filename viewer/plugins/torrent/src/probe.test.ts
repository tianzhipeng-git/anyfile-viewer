import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { assertProbeBoundedReads, assertReadsWithin, createTrackedFile } from "@anyfile/viewer-test";

import { MAX_TORRENT_BYTES } from "./parse";
import { TORRENT_PROBE_BYTES, probeTorrent } from "./probe";

const examples = join(process.cwd(), "examples");
const sample = new Uint8Array(readFileSync(join(examples, "sintel.torrent")));

const encode = (text: string) => new TextEncoder().encode(text);

function context(contents: BlobPart) {
  return { file: new File([contents], "sample.torrent"), signal: new AbortController().signal };
}

describe("torrent probe", () => {
  it("recognizes a real torrent sample", async () => {
    await expect(probeTorrent(context(sample.slice().buffer as ArrayBuffer))).resolves.toBe(3);
  });

  it("recognizes a minimal metainfo dictionary and a trackerless one", async () => {
    await expect(probeTorrent(context(encode("d4:infod6:lengthi1e4:name1:ae")))).resolves.toBe(3);
    await expect(probeTorrent(context(encode("d8:announce3:url4:infod4:name1:ae")))).resolves.toBe(3);
  });

  it("recognizes a valid torrent larger than the 64 KiB probe window", async () => {
    const piecesLen = TORRENT_PROBE_BYTES + 4096;
    const prefix = encode(`d8:announce3:url4:infod6:lengthi1048576e4:name8:big.file12:piece lengthi262144e6:pieces${piecesLen}:`);
    const large = new Uint8Array(prefix.length + piecesLen + 2);
    large.set(prefix, 0);
    large.fill(0xab, prefix.length, prefix.length + piecesLen);
    large[large.length - 2] = 0x65; // close info dict
    large[large.length - 1] = 0x65; // close root dict
    const { file, reads } = createTrackedFile(large, "large.torrent");
    await expect(probeTorrent({ file, signal: new AbortController().signal })).resolves.toBe(3);
    assertReadsWithin(reads, [{ start: 0, end: TORRENT_PROBE_BYTES }]);
  });

  it("rejects bencode that is not a torrent and non-bencode input", async () => {
    await expect(probeTorrent(context(encode("d3:foo3:bare")))).resolves.toBe(0);
    await expect(probeTorrent(context(encode("i42e")))).resolves.toBe(0);
    await expect(probeTorrent(context(encode("not bencode")))).resolves.toBe(0);
    await expect(probeTorrent(context(encode("d4:info[")))).resolves.toBe(0);
    await expect(probeTorrent(context(encode("d4:infod4:name1:a")))).resolves.toBe(0);
  });

  it("does not treat `info` inside a string value as a top-level key", async () => {
    await expect(probeTorrent(context(encode("d7:comment4:info4:name1:ae")))).resolves.toBe(0);
  });

  it("reads only a bounded head window", async () => {
    const { file, reads } = createTrackedFile(sample, "sintel.torrent");
    await probeTorrent({ file, signal: new AbortController().signal });
    assertReadsWithin(reads, [{ start: 0, end: TORRENT_PROBE_BYTES }]);
  });

  it("reads at most TORRENT_PROBE_BYTES on an oversized virtual file", async () => {
    const seed = encode("d8:announce3:url4:info");
    const result = await assertProbeBoundedReads(probeTorrent, "large.torrent", {
      seedBytes: seed,
      virtualSize: 64 * 1024 * 1024,
      maxSliceBytes: TORRENT_PROBE_BYTES,
      maxTotalBytesRead: TORRENT_PROBE_BYTES,
    });
    expect(result.supportLevel).toBe(0);
  });

  it("rejects files above the torrent size limit without reading", async () => {
    const slice = vi.fn();
    const oversized = { name: "huge.torrent", size: MAX_TORRENT_BYTES + 1, slice } as unknown as File;
    await expect(probeTorrent({ file: oversized, signal: new AbortController().signal })).resolves.toBe(0);
    expect(slice).not.toHaveBeenCalled();
  });

  it("propagates cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeTorrent({ file: new File([sample.slice().buffer as ArrayBuffer], "sintel.torrent"), signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});

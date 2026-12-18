// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createBufferBinarySource } from "@anyfile/viewer-test";

import { discoverMatroskaSubtitles } from "./subtitles-mkv";

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function vintSize(value: number): Uint8Array {
  if (value < 0x7f) return Uint8Array.of(0x80 | value);
  if (value < 0x3fff) return Uint8Array.of(0x40 | (value >> 8), value & 0xff);
  throw new Error(`Unsupported test vint size: ${value}`);
}

function el(idBytes: readonly number[], payload: Uint8Array): Uint8Array {
  return concat(Uint8Array.from(idBytes), vintSize(payload.byteLength), payload);
}

function unknownSizeEl(idBytes: readonly number[], payload: Uint8Array): Uint8Array {
  // 1-byte unknown VINT size is 0xff
  return concat(Uint8Array.from(idBytes), Uint8Array.of(0xff), payload);
}

function uintBytes(value: number): Uint8Array {
  if (value <= 0xff) return Uint8Array.of(value);
  if (value <= 0xffff) return Uint8Array.of((value >> 8) & 0xff, value & 0xff);
  return Uint8Array.of((value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff);
}

function ascii(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function simpleBlock(trackNumber: number, relTs: number, text: string): Uint8Array {
  const payload = ascii(text);
  const block = new Uint8Array(4 + payload.byteLength);
  block[0] = 0x80 | trackNumber; // 1-byte VINT track number
  block[1] = (relTs >> 8) & 0xff;
  block[2] = relTs & 0xff;
  block[3] = 0x00; // flags
  block.set(payload, 4);
  return el([0xa3], block);
}

function buildMkvWithUnknownSizeClusters(): Uint8Array {
  const ebml = el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], ascii("matroska")));
  const info = el([0x15, 0x49, 0xa9, 0x66], el([0x2a, 0xd7, 0xb1], uintBytes(1_000_000)));
  const trackEntry = el([0xae], concat(
    el([0xd7], uintBytes(1)), // TrackNumber = 1
    el([0x83], uintBytes(0x11)), // TrackType = subtitle
    el([0x86], ascii("S_TEXT/UTF8")), // CodecID
    el([0x22, 0xb5, 0x9c], ascii("eng")),
  ));
  const tracks = el([0x16, 0x54, 0xae, 0x6b], trackEntry);

  // Two consecutive unknown-size Clusters followed by a known-size Cluster.
  const cluster1 = unknownSizeEl([0x1f, 0x43, 0xb6, 0x75], concat(
    el([0xe7], uintBytes(1000)),
    simpleBlock(1, 0, "First cue"),
  ));
  const cluster2 = unknownSizeEl([0x1f, 0x43, 0xb6, 0x75], concat(
    el([0xe7], uintBytes(5000)),
    simpleBlock(1, 500, "Second cue"),
  ));
  const cluster3 = el([0x1f, 0x43, 0xb6, 0x75], concat(
    el([0xe7], uintBytes(9000)),
    simpleBlock(1, 250, "Third cue"),
  ));

  const segment = unknownSizeEl([0x18, 0x53, 0x80, 0x67], concat(info, tracks, cluster1, cluster2, cluster3));
  return concat(ebml, segment);
}

describe("subtitles-mkv", () => {
  it("resumes scanning across consecutive unknown-size Clusters", async () => {
    const bytes = buildMkvWithUnknownSizeClusters();
    const source = createBufferBinarySource(bytes, "stream.mkv");
    const signal = new AbortController().signal;

    const { subtitles } = await discoverMatroskaSubtitles(source, signal);
    expect(subtitles).toHaveLength(1);

    const extracted = await subtitles[0]!.readCues(signal);
    expect(extracted.truncated).toBe(false);
    expect(extracted.cues).toEqual([
      { index: 1, startSeconds: 1, endSeconds: null, text: "First cue" },
      { index: 2, startSeconds: 5.5, endSeconds: null, text: "Second cue" },
      { index: 3, startSeconds: 9.25, endSeconds: null, text: "Third cue" },
    ]);
  });
});

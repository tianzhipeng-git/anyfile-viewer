// @vitest-environment node
import { crc32, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { decodePng } from "./png-decode";

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)) >>> 0);
  return out;
}

function buildPng(
  width: number,
  height: number,
  bitDepth: number,
  colorType: number,
  scanlines: readonly Uint8Array[],
  extraChunks: readonly Uint8Array[] = [],
): Uint8Array {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;

  const raw = Buffer.concat(scanlines.map((line) => Buffer.concat([Buffer.from([0]), line])));
  return new Uint8Array(
    Buffer.concat([
      PNG_SIG,
      chunk("IHDR", ihdr),
      ...extraChunks,
      chunk("IDAT", deflateSync(raw)),
      chunk("IEND", new Uint8Array(0)),
    ]),
  );
}

describe("decodePng", () => {
  it("decodes 8-bit indexed palette PNG with tRNS alpha", () => {
    const plte = new Uint8Array([
      255, 0, 0, // 0: red
      0, 255, 0, // 1: green
      0, 0, 255, // 2: blue
    ]);
    const trns = new Uint8Array([0, 128]); // index 0 transparent, index 1 semi-transparent, index 2 opaque
    const png = buildPng(
      3,
      1,
      8,
      3,
      [new Uint8Array([0, 1, 2])],
      [chunk("PLTE", plte), chunk("tRNS", trns)],
    );

    const decoded = decodePng(png);
    expect(decoded.width).toBe(3);
    expect(decoded.height).toBe(1);
    expect(decoded.bitDepth).toBe(8);
    expect(decoded.hasAlpha).toBe(true);
    expect(Array.from(decoded.rgba)).toEqual([
      255, 0, 0, 0,
      0, 255, 0, 128,
      0, 0, 255, 255,
    ]);
  });

  it("decodes 4-bit indexed palette PNG without tRNS", () => {
    const plte = new Uint8Array([
      10, 20, 30,
      40, 50, 60,
      70, 80, 90,
    ]);
    // 3 pixels packed into 2 bytes: [0x01, 0x20] -> indices 0, 1, 2 (trailing nibble ignored)
    const png = buildPng(3, 1, 4, 3, [new Uint8Array([0x01, 0x20])], [chunk("PLTE", plte)]);
    const decoded = decodePng(png);
    expect(decoded.hasAlpha).toBe(false);
    expect(Array.from(decoded.rgba)).toEqual([
      10, 20, 30, 255,
      40, 50, 60, 255,
      70, 80, 90, 255,
    ]);
  });

  it("decodes 1-bit and 2-bit grayscale PNGs with scaling and optional tRNS", () => {
    // 1-bit: 3 pixels [1, 0, 1] -> 0b1010_0000 = 0xa0
    const png1 = buildPng(3, 1, 1, 0, [new Uint8Array([0xa0])]);
    const decoded1 = decodePng(png1);
    expect(decoded1.hasAlpha).toBe(false);
    expect(Array.from(decoded1.rgba)).toEqual([
      255, 255, 255, 255,
      0, 0, 0, 255,
      255, 255, 255, 255,
    ]);

    // 2-bit: 4 pixels [0, 1, 2, 3] -> 0b00_01_10_11 = 0x1b, with tRNS gray=1 transparent
    const png2 = buildPng(4, 1, 2, 0, [new Uint8Array([0x1b])], [chunk("tRNS", new Uint8Array([0, 1]))]);
    const decoded2 = decodePng(png2);
    expect(decoded2.hasAlpha).toBe(true);
    expect(Array.from(decoded2.rgba)).toEqual([
      0, 0, 0, 255,
      85, 85, 85, 0,
      170, 170, 170, 255,
      255, 255, 255, 255,
    ]);
  });

  it("rejects indexed PNG missing PLTE or with out-of-range palette index", () => {
    const missingPlte = buildPng(1, 1, 8, 3, [new Uint8Array([0])]);
    expect(() => decodePng(missingPlte)).toThrow(/PLTE/);

    const badIndex = buildPng(1, 1, 8, 3, [new Uint8Array([5])], [chunk("PLTE", new Uint8Array([1, 2, 3]))]);
    expect(() => decodePng(badIndex)).toThrow(/palette index 5/i);
  });
});

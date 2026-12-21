import { describe, expect, it } from "vitest";
import { inspectDicom, openDicom, readFrame, renderFrame, windowPixel } from "./decoder";
import {
  dicomFixture,
  encodeJpegBaselineFrame,
  encodeJpegLosslessFrame,
  encodeRleFrame,
} from "./fixtures";
import { probeDicom } from "./probe";
import { MAX_HEADER_BYTES } from "./types";

const gray = (rgba: Uint8ClampedArray) => Array.from(rgba).filter((_, i) => i % 4 === 0);
const decode = (options: Parameters<typeof dicomFixture>[0] = {}) => {
  const bytes = dicomFixture(options);
  const source = inspectDicom(bytes, bytes.length);
  return { source, result: renderFrame(source, bytes.subarray(source.offset, source.offset + source.frameBytes)) };
};
const decodeCompressed = async (options: Parameters<typeof dicomFixture>[0], frame = 0) => {
  const bytes = dicomFixture(options);
  const file = new File([bytes], "compressed.dcm");
  const source = await openDicom(file);
  const result = await readFrame(file, source, frame);
  return { source, result };
};

describe("DICOM decoding", () => {
  it.each(["1.2.840.10008.1.2", "1.2.840.10008.1.2.1", "1.2.840.10008.1.2.2"])("decodes native syntax %s", (syntax) => {
    const { source, result } = decode({ syntax });
    expect(source.info.reason).toBeUndefined();
    expect(gray(result.rgba)).toEqual([0, 85, 170, 255]);
    expect(result.rgba.filter((_, i) => i % 4 === 3)).toEqual(new Uint8ClampedArray([255, 255, 255, 255]));
  });
  it("sign-extends stored bits, strips unused bits and applies rescale before windowing", () => {
    const { result } = decode({ stored: 12, highBit: 14, signed: true, pixels: [0x7ff8, 0, 800, 1600], slope: 2, intercept: -1000, center: -801, window: 403 });
    expect(gray(result.rgba)).toEqual([0, 2, 128, 255]);
  });
  it("inverts MONOCHROME1 and excludes padding from automatic windowing", () => {
    const { result } = decode({ photometric: "MONOCHROME1", padding: 65535, pixels: [65535, 100, 200, 300] });
    expect(gray(result.rgba)).toEqual([0, 255, 128, 0]);
  });
  it.each([0, 1])("renders RGB with planar configuration %s", (planar) => {
    const pixels = planar ? [10, 100, 20, 150, 30, 200] : [10, 20, 30, 100, 150, 200];
    const { result } = decode({ bits: 8, photometric: "RGB", samples: 3, width: 2, height: 1, planar, pixels });
    expect(Array.from(result.rgba)).toEqual([10, 20, 30, 255, 100, 150, 200, 255]);
  });
  it("reads one selected frame without reading the whole file", async () => {
    const bytes = dicomFixture({ frames: 2, pixels: [0, 100, 200, 300, 300, 200, 100, 0] });
    const file = new File([bytes], "test.dcm");
    const source = await openDicom(file);
    expect(gray((await readFrame(file, source, 1)).rgba)).toEqual([255, 170, 85, 0]);
    await expect(readFrame(file, source, 2)).rejects.toMatchObject({ code: "invalid-file" });
  });
  it("supports LINEAR, threshold, LINEAR_EXACT and SIGMOID window functions", () => {
    expect(windowPixel(0, { center: 0.5, width: 1 }, "LINEAR")).toBe(0);
    expect(windowPixel(1, { center: 0.5, width: 1 }, "LINEAR")).toBe(255);
    expect(windowPixel(100, { center: 100, width: 200 }, "LINEAR_EXACT")).toBe(127.5);
    expect(windowPixel(100, { center: 100, width: 200 }, "SIGMOID")).toBe(127.5);
    expect(windowPixel(1e5, { center: 100, width: 200 }, "LINEAR")).toBe(255);
  });
  it.each([
    [{ syntax: "1.2.840.10008.1.2.4.90" }, "syntax"],
    [{ syntax: "1.2.840.10008.1.2.1.99" }, "syntax"],
    [{ photometric: "PALETTE COLOR" }, "pixels"],
    [{ lut: true }, "transform"],
    [{ voi: "UNKNOWN" }, "transform"],
  ] as const)("retains metadata for unsupported image variants %o", (options, reason) => {
    const bytes = dicomFixture(options);
    expect(inspectDicom(bytes, bytes.length).info.reason).toBe(reason);
  });
  it("rejects invalid signatures, truncated pixels and invalid dimensions", () => {
    expect(() => inspectDicom(new Uint8Array(132), 132)).toThrow();
    const bytes = dicomFixture();
    expect(() => inspectDicom(bytes.subarray(0, bytes.length - 2), bytes.length - 2)).toThrow();
    const empty = dicomFixture({ width: 0 });
    expect(() => inspectDicom(empty, empty.length)).toThrow();
    const large = dicomFixture({ width: 65535, height: 65535 });
    expect(() => inspectDicom(large, large.length)).toThrow(expect.objectContaining({ code: "resource-limit" }));
  });
  it("limits header reads for large files", async () => {
    const bytes = dicomFixture();
    const calls: number[][] = [];
    const file = { size: 1024 ** 3, slice(start: number, end: number) { calls.push([start, end]); return new Blob([bytes]); } } as File;
    await openDicom(file);
    expect(calls).toEqual([[0, MAX_HEADER_BYTES]]);
  });
  it("uses a bounded header probe and respects cancellation", async () => {
    const file = new File([dicomFixture()], "scan.dcm");
    expect(await probeDicom({ file, signal: new AbortController().signal })).toBe(3);
    expect(await probeDicom({ file: new File(["invalid"], "scan.dcm"), signal: new AbortController().signal })).toBe(0);
    const controller = new AbortController(); controller.abort();
    await expect(probeDicom({ file, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  });

  it("decodes RLE Lossless 16-bit signed multi-frame with and without Basic Offset Table", async () => {
    const frame0 = [-1000, 0, 500, 1200];
    const frame1 = [1200, 500, 0, -1000];
    const encoded = [encodeRleFrame(frame0, 2, 2, 1, 16), encodeRleFrame(frame1, 2, 2, 1, 16)];
    for (const withBot of [true, false]) {
      const options = {
        syntax: "1.2.840.10008.1.2.5",
        width: 2, height: 2, frames: 2, bits: 16, signed: true, center: 100, window: 2200,
        encapsulatedFrames: encoded, withBot,
      };
      const file = new File([dicomFixture(options)], "rle.dcm");
      expect(await probeDicom({ file, signal: new AbortController().signal })).toBe(3);
      const source = await openDicom(file);
      expect(source.info.reason).toBeUndefined();
      const ref0 = decode({ width: 2, height: 2, bits: 16, signed: true, center: 100, window: 2200, pixels: frame0 }).result;
      const ref1 = decode({ width: 2, height: 2, bits: 16, signed: true, center: 100, window: 2200, pixels: frame1 }).result;
      expect(Array.from((await readFrame(file, source, 0)).rgba)).toEqual(Array.from(ref0.rgba));
      expect(Array.from((await readFrame(file, source, 1)).rgba)).toEqual(Array.from(ref1.rgba));
    }
  });

  it("decodes RLE Lossless 8-bit RGB, YBR_FULL and multi-fragment frames", async () => {
    const rgbPixels = [10, 20, 30, 100, 150, 200, 255, 0, 128, 40, 80, 120];
    const { result: rgbRes } = await decodeCompressed({
      syntax: "1.2.840.10008.1.2.5", width: 2, height: 2, bits: 8, samples: 3, photometric: "RGB",
      encapsulatedFrames: [encodeRleFrame(rgbPixels, 2, 2, 3, 8)], fragmentSize: 16,
    });
    expect(Array.from(rgbRes.rgba)).toEqual([
      10, 20, 30, 255, 100, 150, 200, 255, 255, 0, 128, 255, 40, 80, 120, 255,
    ]);

    // Pure white (Y=255, Cb=128, Cr=128) and pure gray (Y=128, Cb=128, Cr=128) in YBR_FULL
    const ybrPixels = [255, 128, 128, 128, 128, 128];
    const { result: ybrRes } = await decodeCompressed({
      syntax: "1.2.840.10008.1.2.5", width: 2, height: 1, bits: 8, samples: 3, photometric: "YBR_FULL",
      encapsulatedFrames: [encodeRleFrame(ybrPixels, 2, 1, 3, 8)],
    });
    expect(Array.from(ybrRes.rgba)).toEqual([255, 255, 255, 255, 128, 128, 128, 255]);
  });

  it("decodes JPEG Lossless SV1 (.70) and Process 14 (.57) with predictors, point transform and DRI", async () => {
    const width = 4, height = 4;
    const signed16 = Array.from({ length: 16 }, (_, i) => -1000 + i * 200);
    const ref = decode({ width, height, bits: 16, signed: true, center: 500, window: 3000, pixels: signed16 }).result;

    // SV1 (.70)
    const sv1 = await decodeCompressed({
      syntax: "1.2.840.10008.1.2.4.70", width, height, bits: 16, signed: true, center: 500, window: 3000,
      encapsulatedFrames: [encodeJpegLosslessFrame(signed16, width, height, 1, 16, { ss: 1 })],
    });
    expect(Array.from(sv1.result.rgba)).toEqual(Array.from(ref.rgba));

    // Process 14 (.57) with predictor Ss=4 and restart interval 4
    const p14 = await decodeCompressed({
      syntax: "1.2.840.10008.1.2.4.57", width, height, bits: 16, signed: true, center: 500, window: 3000,
      encapsulatedFrames: [encodeJpegLosslessFrame(signed16, width, height, 1, 16, { ss: 4, restartInterval: 4 })],
    });
    expect(Array.from(p14.result.rgba)).toEqual(Array.from(ref.rgba));

    // 8-bit RGB JPEG Lossless with point transform Pt=1 (even values round-trip exactly)
    const rgbEven = [10, 20, 30, 100, 150, 200, 240, 16, 128, 40, 80, 120];
    const rgbLossless = await decodeCompressed({
      syntax: "1.2.840.10008.1.2.4.57", width: 2, height: 2, bits: 8, samples: 3, photometric: "RGB",
      encapsulatedFrames: [encodeJpegLosslessFrame(rgbEven, 2, 2, 3, 8, { ss: 7, pt: 1 })],
    });
    expect(Array.from(rgbLossless.result.rgba)).toEqual([
      10, 20, 30, 255, 100, 150, 200, 255, 240, 16, 128, 255, 40, 80, 120, 255,
    ]);
  });

  it("groups multi-fragment multi-frame JPEG Lossless without BOT by SOI marker", async () => {
    const f0 = [10, 20, 30, 40];
    const f1 = [200, 150, 100, 50];
    const bytes = dicomFixture({
      syntax: "1.2.840.10008.1.2.4.70", width: 2, height: 2, frames: 2, bits: 8,
      encapsulatedFrames: [
        encodeJpegLosslessFrame(f0, 2, 2, 1, 8),
        encodeJpegLosslessFrame(f1, 2, 2, 1, 8),
      ],
      withBot: false,
      fragmentSize: 20,
    });
    const file = new File([bytes], "multi-frag-jpeg.dcm");
    const source = await openDicom(file);
    const r0 = await readFrame(file, source, 0);
    const r1 = await readFrame(file, source, 1);
    expect(gray(r0.rgba)).toEqual([0, 85, 170, 255]);
    expect(gray(r1.rgba)).toEqual([255, 170, 85, 0]);
  });

  it("decodes JPEG Baseline (.50) and 8-bit Extended (.51) for YBR_FULL_422 and MONOCHROME2", async () => {
    const width = 16, height = 16;
    const solidRed = Array.from({ length: width * height }, () => [220, 30, 40]).flat();
    const { result: color } = await decodeCompressed({
      syntax: "1.2.840.10008.1.2.4.50", width, height, bits: 8, samples: 3, photometric: "YBR_FULL_422",
      encapsulatedFrames: [encodeJpegBaselineFrame(solidRed, width, height, 3, 98)],
    });
    expect(color.rgba[0]).toBeGreaterThan(200);
    expect(color.rgba[1]).toBeLessThan(50);
    expect(color.rgba[2]).toBeLessThan(60);
    expect(color.rgba[3]).toBe(255);

    const monoBytes = Array.from({ length: width * height }, (_, i) => (i % width < 8 ? 20 : 230));
    const { result: mono } = await decodeCompressed({
      syntax: "1.2.840.10008.1.2.4.51", width, height, bits: 8, samples: 1, photometric: "MONOCHROME2",
      center: 128, window: 256,
      encapsulatedFrames: [encodeJpegBaselineFrame(monoBytes, width, height, 1, 98)],
    });
    expect(mono.rgba[0]).toBeLessThan(40);
    expect(mono.rgba[12 * 4]).toBeGreaterThan(210);

    // 12-bit Extended (.51) remains metadata-only
    const extended12 = dicomFixture({
      syntax: "1.2.840.10008.1.2.4.51", width: 2, height: 2, bits: 16, stored: 12,
      encapsulatedFrames: [new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
    });
    expect(inspectDicom(extended12, extended12.length).info.reason).toBe("syntax");
  });

  it("rejects corrupted compressed frames cleanly with invalid-file", async () => {
    const badRle = new File([dicomFixture({
      syntax: "1.2.840.10008.1.2.5", width: 2, height: 2, bits: 8,
      encapsulatedFrames: [new Uint8Array(64)], // numSegments = 0
    })], "bad-rle.dcm");
    const rleSource = await openDicom(badRle);
    await expect(readFrame(badRle, rleSource, 0)).rejects.toMatchObject({ code: "invalid-file" });

    const badJpeg = new File([dicomFixture({
      syntax: "1.2.840.10008.1.2.4.70", width: 2, height: 2, bits: 8,
      encapsulatedFrames: [Uint8Array.from([0x00, 0x00, 0x00, 0x00])],
    })], "bad-jll.dcm");
    const jllSource = await openDicom(badJpeg);
    await expect(readFrame(badJpeg, jllSource, 0)).rejects.toMatchObject({ code: "invalid-file" });

    const badBaseline = new File([dicomFixture({
      syntax: "1.2.840.10008.1.2.4.50", width: 2, height: 2, bits: 8,
      encapsulatedFrames: [Uint8Array.from([0xff, 0xd8, 0x00])],
    })], "bad-jpg.dcm");
    const jpgSource = await openDicom(badBaseline);
    await expect(readFrame(badBaseline, jpgSource, 0)).rejects.toMatchObject({ code: "invalid-file" });
  });
});

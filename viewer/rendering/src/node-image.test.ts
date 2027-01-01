// @vitest-environment node
import { crc32, deflateSync } from "node:zlib";
import jpeg from "jpeg-js";
import { describe, expect, it } from "vitest";
import { AgentError } from "@anyfile/viewer-protocol";
import {
  assertWithinPixelBudget,
  decodeJpegImage,
  decodePngImage,
  decodeSniffedRaster,
  isJpegBytes,
  isPngBytes,
  pngDimensions,
} from "./node-image";

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BUDGET = { maxPixels: 1_000_000, pluginId: "test-plugin" } as const;

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)) >>> 0);
  return out;
}

function redPng(width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 255;
    pixels[i + 3] = 255;
  }
  const raw = Buffer.concat([
    ...Array.from({ length: height }, () => Buffer.concat([Buffer.from([0]), pixels.subarray(0, width * 4)])),
  ]);
  return new Uint8Array(
    Buffer.concat([PNG_SIG, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))]),
  );
}

describe("node-image", () => {
  it("sniffs PNG and JPEG signatures", () => {
    expect(isPngBytes(redPng(1, 1))).toBe(true);
    expect(isJpegBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(isPngBytes(new Uint8Array([1, 2, 3]))).toBe(false);
    expect(isJpegBytes(new Uint8Array([1, 2, 3]))).toBe(false);
  });

  it("reads PNG dimensions from IHDR and rejects short or non-PNG bytes", () => {
    expect(pngDimensions(redPng(3, 5))).toEqual({ width: 3, height: 5 });
    expect(pngDimensions(new Uint8Array(4))).toBeUndefined();
    expect(pngDimensions(new Uint8Array(30))).toBeUndefined();
  });

  it("decodes PNG and JPEG to RGBA8 inside the pixel budget", () => {
    const png = decodePngImage(redPng(2, 2), BUDGET);
    expect(png.width).toBe(2);
    expect(png.height).toBe(2);
    expect(Array.from(png.data.slice(0, 4))).toEqual([255, 0, 0, 255]);

    const jpegBytes = jpeg.encode({ width: 4, height: 2, data: new Uint8Array(4 * 2 * 4).fill(200) }, 90).data;
    const decoded = decodeJpegImage(jpegBytes, BUDGET);
    expect(decoded.width).toBe(4);
    expect(decoded.height).toBe(2);
    expect(decoded.data).toBeInstanceOf(Uint8ClampedArray);
    expect(decoded.data.byteLength).toBe(4 * 2 * 4);
  });

  it("rejects images over the pixel budget with resource-limit before allocating", () => {
    expect(() => decodePngImage(redPng(100, 100), { maxPixels: 9999, pluginId: "test-plugin" })).toThrowError(
      expect.objectContaining({ code: "resource-limit" }),
    );
    const jpegBytes = jpeg.encode({ width: 16, height: 16, data: new Uint8Array(16 * 16 * 4) }, 90).data;
    expect(() => decodeJpegImage(jpegBytes, { maxPixels: 4, pluginId: "test-plugin" })).toThrowError(
      expect.objectContaining({ code: "resource-limit" }),
    );
    expect(() => assertWithinPixelBudget({ width: 0, height: 1 }, BUDGET)).toThrow(AgentError);
    expect(() => assertWithinPixelBudget({ width: 10, height: 10 }, BUDGET)).not.toThrow();
  });

  it("throws invalid-file for a malformed PNG header", () => {
    const bad = redPng(1, 1).slice(0, 24);
    expect(() => decodePngImage(bad, BUDGET)).toThrowError(expect.objectContaining({ code: "invalid-file" }));
  });

  it("decodes sniffed rasters and returns undefined for unknown bytes", () => {
    expect(decodeSniffedRaster(redPng(1, 1), BUDGET)?.width).toBe(1);
    expect(decodeSniffedRaster(new Uint8Array([1, 2, 3, 4]), BUDGET)).toBeUndefined();
  });
});

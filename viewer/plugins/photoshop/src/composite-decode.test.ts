// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { writePsd } from "ag-psd";
import { describe, expect, it } from "vitest";
import { createBufferBinarySource } from "@anyfile/viewer-test";

import {
  computeCompositePreviewDimensions,
  decodePhotoshopCompositeFromSource,
  DOWNSCALED_PREVIEW_MAX_EDGE,
  DOWNSCALED_PREVIEW_MAX_PIXELS,
} from "./composite-decode";
import { decodePhotoshop } from "./decode";
import { inspectPhotoshopFromSource, type AsyncBinarySource } from "./range-inspect";

const SAMPLE_PSD = resolve(__dirname, "../examples/sample_640\u00d7426.psd");

function buildHeader(opts: {
  psb?: boolean;
  channels: number;
  height: number;
  width: number;
  depth: 1 | 8 | 16 | 32;
  colorMode: number;
}): Uint8Array {
  const buf = new Uint8Array(26);
  const view = new DataView(buf.buffer);
  buf.set([0x38, 0x42, 0x50, 0x53]); // 8BPS
  view.setUint16(4, opts.psb ? 2 : 1, false);
  view.setUint16(12, opts.channels, false);
  view.setUint32(14, opts.height, false);
  view.setUint32(18, opts.width, false);
  view.setUint16(22, opts.depth, false);
  view.setUint16(24, opts.colorMode, false);
  return buf;
}

function encodePackBitsRun(value: number, count: number): Uint8Array {
  const out: number[] = [];
  let remaining = count;
  while (remaining > 0) {
    const chunk = Math.min(128, remaining);
    if (chunk === 1) {
      out.push(0, value);
    } else {
      out.push(257 - chunk, value);
    }
    remaining -= chunk;
  }
  return new Uint8Array(out);
}

/**
 * Builds a virtual sparse PSB (>1.5 GiB) with a massive 1.4 GiB Layer & Mask section
 * whose unreferenced pixel gap throws if read, followed by an RLE composite at Section 5.
 */
function createVirtualLargePsbSource(opts: {
  width: number;
  height: number;
  layerSectionBytes: number;
  layerCount?: number;
  color?: [number, number, number];
}): { source: AsyncBinarySource; getBytesRead: () => number } {
  const { width, height, layerSectionBytes, layerCount = 0, color = [12, 180, 240] } = opts;
  const header = buildHeader({ psb: true, channels: 3, height, width, depth: 8, colorMode: 3 });

  // Prefix: Header (26) + ColorModeLen (4=0) + ImageResLen (4=0) + LayerMaskLen (8)
  const prefix = new Uint8Array(26 + 4 + 4 + 8);
  prefix.set(header, 0);
  const prefixView = new DataView(prefix.buffer);
  prefixView.setUint32(26, 0, false);
  prefixView.setUint32(30, 0, false);
  prefixView.setBigUint64(34, BigInt(layerSectionBytes), false);

  // Optional tiny layer info header at the start of Section 4 (if layerCount > 0, no layer records needed for empty count=0)
  const layerHeader = new Uint8Array(10);
  if (layerSectionBytes >= 10) {
    const lv = new DataView(layerHeader.buffer);
    lv.setBigUint64(0, BigInt(layerCount === 0 ? 0 : 2), false);
    lv.setInt16(8, layerCount, false);
  }

  const compositeOffset = prefix.byteLength + layerSectionBytes;
  const rleRows = color.map((c) => encodePackBitsRun(c, width));
  const tableBytes = 3 * height * 4;
  const channelDataBytes = rleRows.reduce((sum, row) => sum + row.byteLength * height, 0);
  const section5Size = 2 + tableBytes + channelDataBytes;
  const totalSize = compositeOffset + section5Size;

  // Build RLE table lazily on demand and serve individual rows without allocating a huge buffer.
  const rowLens = rleRows.map((r) => r.byteLength);
  const channelDataStarts = [
    compositeOffset + 2 + tableBytes,
    compositeOffset + 2 + tableBytes + rowLens[0]! * height,
    compositeOffset + 2 + tableBytes + (rowLens[0]! + rowLens[1]!) * height,
  ];

  let bytesRead = 0;
  const source: AsyncBinarySource = {
    name: "huge-poster.psb",
    size: totalSize,
    async read(offset, length) {
      bytesRead += length;
      const out = new Uint8Array(length);
      for (let i = 0; i < length; ) {
        const pos = offset + i;
        if (pos < prefix.byteLength) {
          const n = Math.min(length - i, prefix.byteLength - pos);
          out.set(prefix.subarray(pos, pos + n), i);
          i += n;
        } else if (pos < prefix.byteLength + layerHeader.byteLength) {
          const rel = pos - prefix.byteLength;
          const n = Math.min(length - i, layerHeader.byteLength - rel);
          out.set(layerHeader.subarray(rel, rel + n), i);
          i += n;
        } else if (pos < compositeOffset) {
          throw new Error(`Unexpected read inside 1.4 GiB layer pixel payload at offset ${pos}`);
        } else if (pos < compositeOffset + 2) {
          // compression = 1 (RLE)
          const comp = new Uint8Array([0, 1]);
          const rel = pos - compositeOffset;
          const n = Math.min(length - i, 2 - rel);
          out.set(comp.subarray(rel, rel + n), i);
          i += n;
        } else if (pos < compositeOffset + 2 + tableBytes) {
          const tableRel = pos - (compositeOffset + 2);
          const entryIdx = Math.floor(tableRel / 4);
          const ch = Math.floor(entryIdx / height);
          const rowLen = rowLens[ch]!;
          const entryBuf = new Uint8Array(4);
          new DataView(entryBuf.buffer).setUint32(0, rowLen, false);
          const inEntry = tableRel % 4;
          const n = Math.min(length - i, 4 - inEntry);
          out.set(entryBuf.subarray(inEntry, inEntry + n), i);
          i += n;
        } else {
          // Inside RLE scanline data
          let ch = 2;
          if (pos < channelDataStarts[1]!) ch = 0;
          else if (pos < channelDataStarts[2]!) ch = 1;
          const rowBytes = rleRows[ch]!;
          const rel = (pos - channelDataStarts[ch]!) % rowBytes.byteLength;
          const n = Math.min(length - i, rowBytes.byteLength - rel);
          out.set(rowBytes.subarray(rel, rel + n), i);
          i += n;
        }
      }
      return out;
    },
  };

  return { source, getBytesRead: () => bytesRead };
}

describe("Photoshop range-based composite decoder", () => {
  it("matches ag-psd pixel-for-pixel on the real PSD example fixture", async () => {
    const bytes = new Uint8Array(readFileSync(SAMPLE_PSD));
    const expected = decodePhotoshop(bytes);
    const source = createBufferBinarySource(bytes, "sample.psd");
    const signal = new AbortController().signal;

    const inspection = await inspectPhotoshopFromSource(source, signal);
    const actual = await decodePhotoshopCompositeFromSource(source, inspection, signal);

    expect(actual.width).toBe(expected.info.width);
    expect(actual.height).toBe(expected.info.height);
    expect(actual.info).toEqual(expected.info);
    expect(actual.rgba).toEqual(expected.rgba);
  });

  it("matches ag-psd on PSD RLE with alpha and white-matte removal", async () => {
    const sourceRgba = new Uint8ClampedArray([
      255, 0, 0, 255, 0, 128, 255, 128, 10, 20, 30, 255, 40, 50, 60, 200,
      0, 255, 0, 255, 255, 255, 0, 64, 70, 80, 90, 255, 100, 110, 120, 180,
    ]);
    const psdBuffer = writePsd({
      width: 4,
      height: 2,
      imageData: { width: 4, height: 2, data: sourceRgba },
      children: [{ name: "Layer 1" }],
    });
    const bytes = new Uint8Array(psdBuffer);
    const expected = decodePhotoshop(bytes);
    const source = createBufferBinarySource(bytes, "alpha.psd");
    const signal = new AbortController().signal;

    const inspection = await inspectPhotoshopFromSource(source, signal);
    const actual = await decodePhotoshopCompositeFromSource(source, inspection, signal);

    expect(actual.width).toBe(4);
    expect(actual.height).toBe(2);
    expect(actual.rgba).toEqual(expected.rgba);
  });

  it("decodes a virtual >1.5 GiB PSB without reading Section 4 layer pixel payloads", async () => {
    const layerSectionBytes = 1500 * 1024 * 1024; // 1.5 GiB
    const { source, getBytesRead } = createVirtualLargePsbSource({
      width: 64,
      height: 32,
      layerSectionBytes,
      color: [30, 144, 255],
    });
    expect(source.size).toBeGreaterThan(1500 * 1024 * 1024);

    const signal = new AbortController().signal;
    const inspection = await inspectPhotoshopFromSource(source, signal);
    const decoded = await decodePhotoshopCompositeFromSource(source, inspection, signal);

    expect(decoded.width).toBe(64);
    expect(decoded.height).toBe(32);
    expect(decoded.info.previewWidth).toBeUndefined();
    expect(decoded.rgba[0]).toBe(30);
    expect(decoded.rgba[1]).toBe(144);
    expect(decoded.rgba[2]).toBe(255);
    expect(decoded.rgba[3]).toBe(255);
    expect(getBytesRead()).toBeLessThan(64 * 1024);
  });

  it("automatically downscales oversized >64 Mi-pixel PSB canvases while reading bounded scanlines", async () => {
    const dims = computeCompositePreviewDimensions(20_000, 10_000);
    expect(dims.downscaled).toBe(true);
    expect(dims.width * dims.height).toBeLessThanOrEqual(DOWNSCALED_PREVIEW_MAX_PIXELS);
    expect(Math.max(dims.width, dims.height)).toBeLessThanOrEqual(DOWNSCALED_PREVIEW_MAX_EDGE);
    expect(dims.width / dims.height).toBeCloseTo(2, 2);

    const { source, getBytesRead } = createVirtualLargePsbSource({
      width: 20_000,
      height: 10_000,
      layerSectionBytes: 300 * 1024 * 1024,
      color: [200, 80, 40],
    });
    const signal = new AbortController().signal;
    const inspection = await inspectPhotoshopFromSource(source, signal);
    const decoded = await decodePhotoshopCompositeFromSource(source, inspection, signal, {
      maxDimension: 256,
    });

    expect(decoded.width).toBe(256);
    expect(decoded.height).toBe(128);
    expect(decoded.info.width).toBe(20_000);
    expect(decoded.info.height).toBe(10_000);
    expect(decoded.info.previewWidth).toBe(256);
    expect(decoded.info.previewHeight).toBe(128);
    expect(decoded.rgba[0]).toBe(200);
    expect(decoded.rgba[1]).toBe(80);
    expect(decoded.rgba[2]).toBe(40);
    expect(decoded.rgba[3]).toBe(255);
    // Reads only header + RLE table + composite scanlines, skipping the entire 300 MiB Section 4 layer payload.
    expect(getBytesRead()).toBeLessThan(12 * 1024 * 1024);
    expect(source.size).toBeGreaterThan(300 * 1024 * 1024);
  });

  it("decodes 16-bit raw RGB and indexed-color PSD composites", async () => {
    // 16-bit raw 2x1 RGB: pixel 0 = (0xFF00, 0x0000, 0x8000), pixel 1 = (0x0000, 0xC000, 0x4000)
    const header = buildHeader({ psb: false, channels: 3, height: 1, width: 2, depth: 16, colorMode: 3 });
    const raw16 = new Uint8Array([
      0xff, 0x00, 0x00, 0x00, // R
      0x00, 0x00, 0xc0, 0x00, // G
      0x80, 0x00, 0x40, 0x00, // B
    ]);
    const buf = new Uint8Array(26 + 12 + 2 + raw16.byteLength);
    buf.set(header, 0);
    // ColorModeLen=0, ImageResLen=0, LayerMaskLen=0, Compression=0 (all zeros)
    buf.set(raw16, 40);

    const source = createBufferBinarySource(buf, "rgb16.psd");
    const signal = new AbortController().signal;
    const inspection = await inspectPhotoshopFromSource(source, signal);
    const decoded = await decodePhotoshopCompositeFromSource(source, inspection, signal);
    expect(Array.from(decoded.rgba)).toEqual([255, 0, 128, 255, 0, 192, 64, 255]);

    // Indexed 8-bit raw 2x1
    const idxHeader = buildHeader({ psb: false, channels: 1, height: 1, width: 2, depth: 8, colorMode: 2 });
    const palette = new Uint8Array(768);
    palette[1] = 10; palette[256 + 1] = 20; palette[512 + 1] = 30;
    palette[2] = 40; palette[256 + 2] = 50; palette[512 + 2] = 60;
    const idxBuf = new Uint8Array(26 + 4 + 768 + 4 + 4 + 2 + 2);
    idxBuf.set(idxHeader, 0);
    new DataView(idxBuf.buffer).setUint32(26, 768, false);
    idxBuf.set(palette, 30);
    idxBuf.set([1, 2], idxBuf.byteLength - 2);

    const idxSource = createBufferBinarySource(idxBuf, "indexed.psd");
    const idxInspection = await inspectPhotoshopFromSource(idxSource, signal);
    const idxDecoded = await decodePhotoshopCompositeFromSource(idxSource, idxInspection, signal);
    expect(Array.from(idxDecoded.rgba)).toEqual([10, 20, 30, 255, 40, 50, 60, 255]);
  });

  it("rejects missing or unsupported composite compression", async () => {
    const header = buildHeader({ psb: true, channels: 3, height: 1, width: 1, depth: 8, colorMode: 3 });
    const missingBuf = new Uint8Array(26 + 4 + 4 + 8);
    missingBuf.set(header, 0);
    const signal = new AbortController().signal;
    const missingSrc = createBufferBinarySource(missingBuf, "missing.psb");
    const missingInsp = await inspectPhotoshopFromSource(missingSrc, signal);
    await expect(decodePhotoshopCompositeFromSource(missingSrc, missingInsp, signal)).rejects.toThrow(/missing/i);

    const zipBuf = new Uint8Array(26 + 4 + 4 + 8 + 2);
    zipBuf.set(header, 0);
    new DataView(zipBuf.buffer).setUint16(42, 2, false); // ZIP
    const zipSrc = createBufferBinarySource(zipBuf, "zip.psb");
    const zipInsp = await inspectPhotoshopFromSource(zipSrc, signal);
    await expect(decodePhotoshopCompositeFromSource(zipSrc, zipInsp, signal)).rejects.toThrow(/compression/i);
  });
});

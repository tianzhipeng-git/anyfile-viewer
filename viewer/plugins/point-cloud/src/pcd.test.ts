// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { assertReadsWithin, createTrackedFile } from "@anyfile/viewer-test";
import { buildVertexColors } from "./colormap";
import { decompressLzf, parsePcdHeader, readPcd, type SliceReader } from "./pcd";
import { probePointCloud } from "./probe";

const EXAMPLES = resolve(__dirname, "../examples");

function readerFromBytes(bytes: Uint8Array): SliceReader {
  return {
    size: bytes.byteLength,
    async read(offset, length) {
      return bytes.subarray(offset, Math.min(bytes.byteLength, offset + length));
    },
  };
}

describe("PCD binary, binary_compressed, and coloring", () => {
  it("probes ascii, binary, and binary_compressed PCDs with bounded reads and rejects unknown encodings", async () => {
    const signal = new AbortController().signal;
    for (const file of ["helix.pcd", "helix-binary.pcd", "helix-compressed.pcd"]) {
      const bytes = new Uint8Array(readFileSync(resolve(EXAMPLES, file)));
      const tracked = createTrackedFile(bytes, file);
      expect(await probePointCloud({ file: tracked.file, signal })).toBe(2);
      assertReadsWithin(tracked.reads, [{ start: 0, end: 65_536 }]);
    }

    const unsupported = new File(
      ["VERSION .7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nPOINTS 1\nDATA unknown\n"],
      "bad.pcd",
    );
    expect(await probePointCloud({ file: unsupported, signal })).toBe(0);
  });

  it("parses helix-binary.pcd with concrete points, bounds, RGB colors, and intensity", async () => {
    const bytes = new Uint8Array(readFileSync(resolve(EXAMPLES, "helix-binary.pcd")));
    const parsed = await readPcd(readerFromBytes(bytes));
    expect(parsed.header.dataFormat).toBe("binary");
    expect(parsed.pointCount).toBe(2000);
    expect(parsed.hasColor).toBe(true);
    expect(parsed.hasIntensity).toBe(true);
    expect(parsed.bounds.min[2]).toBeCloseTo(0, 4);
    expect(parsed.bounds.max[2]).toBeCloseTo(1999 / 400, 3);
    expect(parsed.samplePoints[0].rgb).toEqual([0, 0, 255]);
    expect(parsed.samplePoints[0].intensity).toBeCloseTo(10, 3);
    expect(parsed.samplePoints[1999].rgb).toEqual([255, 0, 0]);
    expect(parsed.samplePoints[1999].intensity).toBeCloseTo(100, 3);
  });

  it("parses helix-compressed.pcd (LZF planar SoA) matching helix-binary.pcd", async () => {
    const bytes = new Uint8Array(readFileSync(resolve(EXAMPLES, "helix-compressed.pcd")));
    const parsed = await readPcd(readerFromBytes(bytes));
    expect(parsed.header.dataFormat).toBe("binary_compressed");
    expect(parsed.pointCount).toBe(2000);
    expect(parsed.hasColor).toBe(true);
    expect(parsed.hasIntensity).toBe(true);
    expect(parsed.samplePoints[0].x).toBeCloseTo(1, 5);
    expect(parsed.samplePoints[0].rgb).toEqual([0, 0, 255]);
    expect(parsed.samplePoints[0].intensity).toBeCloseTo(10, 3);
    expect(parsed.samplePoints[1999].rgb).toEqual([255, 0, 0]);
    expect(parsed.samplePoints[1999].intensity).toBeCloseTo(100, 3);
  });

  it("supports padding fields (COUNT > 1), skips NaN organized points, and unpacks ASCII float rgb", async () => {
    // Binary PCD with `_` padding of COUNT 4 and one NaN point
    const header = new TextEncoder().encode(
      "VERSION .7\nFIELDS x y z _ r g b\nSIZE 4 4 4 1 1 1 1\nTYPE F F F U U U U\nCOUNT 1 1 1 4 1 1 1\nPOINTS 2\nDATA binary\n",
    );
    const body = new Uint8Array(2 * 19);
    const view = new DataView(body.buffer);
    // Point 0: NaN (organized invalid depth)
    view.setFloat32(0, NaN, true);
    view.setFloat32(4, NaN, true);
    view.setFloat32(8, NaN, true);
    // Point 1: valid point with separate uint8 r/g/b
    view.setFloat32(19, 1.5, true);
    view.setFloat32(23, 2.5, true);
    view.setFloat32(27, 3.5, true);
    body[35] = 255;
    body[36] = 128;
    body[37] = 0;

    const full = new Uint8Array(header.byteLength + body.byteLength);
    full.set(header, 0);
    full.set(body, header.byteLength);
    const parsed = await readPcd(readerFromBytes(full));
    expect(parsed.pointCount).toBe(1);
    expect(parsed.samplePoints[0]).toMatchObject({ x: 1.5, y: 2.5, z: 3.5, rgb: [255, 128, 0] });

    // ASCII PCD with float-packed rgb and intensity
    const f32 = new Float32Array(1);
    new Uint32Array(f32.buffer)[0] = 0x00ff8040;
    const ascii = new TextEncoder().encode(
      `VERSION .7\nFIELDS x y z rgb intensity\nSIZE 4 4 4 4 4\nTYPE F F F F F\nCOUNT 1 1 1 1 1\nPOINTS 2\nDATA ascii\n0 0 0 ${f32[0]} 12.5\n1 2 3 ${f32[0]} 45.5\n`,
    );
    const asciiParsed = await readPcd(readerFromBytes(ascii));
    expect(asciiParsed.pointCount).toBe(2);
    expect(asciiParsed.hasColor).toBe(true);
    expect(asciiParsed.hasIntensity).toBe(true);
    expect(asciiParsed.samplePoints[0].rgb).toEqual([255, 128, 64]);
    expect(asciiParsed.samplePoints[1].intensity).toBeCloseTo(45.5, 4);
  });

  it("handles overlapping LZF back-references and rejects corrupt or oversized compressed payloads", async () => {
    // Literal 'A' (ctrl=0, 'A'), then back-ref offset=0 (ref=outPos-1), len=1+2=3 -> "AAAA"
    const lzf = new Uint8Array([0x00, 0x41, 0x20, 0x00]);
    expect(new TextDecoder().decode(decompressLzf(lzf, 4))).toBe("AAAA");

    // Corrupt back-reference (ref < 0)
    expect(() => decompressLzf(new Uint8Array([0x20, 0x05]), 4)).toThrow();

    // Oversized uncompressedSize hits RangeError (resource-limit)
    const hdr = new TextEncoder().encode(
      "VERSION .7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nPOINTS 1\nDATA binary_compressed\n",
    );
    const oversized = new Uint8Array(hdr.byteLength + 12);
    oversized.set(hdr, 0);
    const view = new DataView(oversized.buffer);
    view.setUint32(hdr.byteLength, 4, true);
    view.setUint32(hdr.byteLength + 4, 300 * 1024 * 1024, true);
    await expect(readPcd(readerFromBytes(oversized))).rejects.toBeInstanceOf(RangeError);

    // Truncated binary payload
    const truncHdr = new TextEncoder().encode(
      "VERSION .7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nPOINTS 10\nDATA binary\n",
    );
    const trunc = new Uint8Array(truncHdr.byteLength + 12);
    trunc.set(truncHdr, 0);
    await expect(readPcd(readerFromBytes(trunc))).rejects.toThrow("Truncated binary PCD");

    expect(() => parsePcdHeader(new TextEncoder().encode("FIELDS x y\nDATA ascii\n"))).toThrow();
  });

  it("builds vertex colors for rgb, intensity, elevation, and solid modes", () => {
    const pos = new Float32Array([0, 0, 0, 1, 0, 10]);
    const rgb = new Float32Array([1, 0, 0, 0, 1, 0]);
    const intensities = new Float32Array([0, 100]);

    expect(buildVertexColors(pos, "solid", rgb, intensities, [0, 100])).toBeNull();
    expect(buildVertexColors(pos, "rgb", rgb, intensities, [0, 100])).toEqual(rgb);

    const intColors = buildVertexColors(pos, "intensity", rgb, intensities, [0, 100]);
    expect(intColors).toHaveLength(6);
    expect(intColors![0]).not.toEqual(intColors![3]);

    const elevColors = buildVertexColors(pos, "elevation");
    expect(elevColors).toHaveLength(6);
    expect(elevColors![0]).not.toEqual(elevColors![3]);
  });
});

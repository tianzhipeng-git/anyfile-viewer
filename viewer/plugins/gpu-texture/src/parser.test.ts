import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assertProbeBoundedReads } from "@anyfile/viewer-test";
import { decodeTextureSurface, renderSurfaceToRgba8 } from "./decode-surface";
import { decodeBc6h } from "./decoders/bc6h";
import { decodeBc7 } from "./decoders/bc7";
import { decodeBc1, decodeBc2, decodeBc3, decodeBc4, decodeBc5 } from "./decoders/bcn";
import { decodeEtc } from "./decoders/etc";
import { decodeUncompressedHdr, decodeUncompressedLdr } from "./decoders/uncompressed";
import { parseGpuTextureHeaderBytes, probeGpuTexture } from "./probe";

function loadExampleBytes(name: string): Uint8Array {
  const buf = readFileSync(`examples/${name}`);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
}

function makeRangeReader(bytes: Uint8Array) {
  return async (offset: number, length: number) => bytes.subarray(offset, offset + length);
}

describe("gpu-texture parsers, probe, and decoders", () => {
  it("probes real DDS, KTX, and KTX2 examples with bounded reads", async () => {
    for (const name of [
      "checker-bc1-mipmaps.dds",
      "skybox-cubemap-rgba8.dds",
      "gradient-bc7.ktx2",
      "pattern-rgba8.ktx",
    ]) {
      const bytes = loadExampleBytes(name);
      const file = new File([bytes.slice()], name);
      const level = await probeGpuTexture({ file, signal: new AbortController().signal });
      expect(level).toBe(4);
    }

    await assertProbeBoundedReads(
      probeGpuTexture,
      "checker-bc1-mipmaps.dds",
      { seedBytes: loadExampleBytes("checker-bc1-mipmaps.dds") },
    );
    await assertProbeBoundedReads(
      probeGpuTexture,
      "gradient-bc7.ktx2",
      { seedBytes: loadExampleBytes("gradient-bc7.ktx2") },
    );
    await assertProbeBoundedReads(
      probeGpuTexture,
      "pattern-rgba8.ktx",
      { seedBytes: loadExampleBytes("pattern-rgba8.ktx") },
    );
  });

  it("rejects disguised and truncated files in probe", async () => {
    const disguised = new File([new TextEncoder().encode("not a texture file at all".repeat(8))], "fake.dds");
    const r1 = await probeGpuTexture({ file: disguised, signal: new AbortController().signal });
    expect(r1).toBe(0);

    const truncated = new File([loadExampleBytes("checker-bc1-mipmaps.dds").slice(0, 140)], "trunc.dds");
    const r2 = await probeGpuTexture({ file: truncated, signal: new AbortController().signal });
    expect(r2).toBe(0);
  });

  it("decodes DX9 BC1 mipmap chain from checker-bc1-mipmaps.dds", async () => {
    const bytes = loadExampleBytes("checker-bc1-mipmaps.dds");
    const info = parseGpuTextureHeaderBytes(bytes, bytes.byteLength)!;
    expect(info.container).toBe("dds");
    expect(info.width).toBe(64);
    expect(info.height).toBe(64);
    expect(info.mipCount).toBe(7);
    expect(info.format.id).toBe("BC1_UNORM");

    const mip0 = await decodeTextureSurface(
      info,
      makeRangeReader(bytes),
      { mipLevel: 0, faceIndex: 0, layerIndex: 0, depthIndex: 0, cubemapCross: false },
      new AbortController().signal,
    );
    expect(mip0.width).toBe(64);
    expect(mip0.height).toBe(64);
    expect(mip0.rgba8?.byteLength).toBe(64 * 64 * 4);

    const mip2 = await decodeTextureSurface(
      info,
      makeRangeReader(bytes),
      { mipLevel: 2, faceIndex: 0, layerIndex: 0, depthIndex: 0, cubemapCross: false },
      new AbortController().signal,
    );
    expect(mip2.width).toBe(16);
    expect(mip2.height).toBe(16);
    // Mip 0 and Mip 2 use distinct color palettes
    expect(Array.from(mip0.rgba8!.subarray(0, 3))).not.toEqual(
      Array.from(mip2.rgba8!.subarray(0, 3)),
    );
  });

  it("decodes DX10 6-face cubemap and 4x3 cross view from skybox-cubemap-rgba8.dds", async () => {
    const bytes = loadExampleBytes("skybox-cubemap-rgba8.dds");
    const info = parseGpuTextureHeaderBytes(bytes, bytes.byteLength)!;
    expect(info.isCubemap).toBe(true);
    expect(info.faceCount).toBe(6);
    expect(info.mipCount).toBe(2);

    const face0 = await decodeTextureSurface(
      info,
      makeRangeReader(bytes),
      { mipLevel: 0, faceIndex: 0, layerIndex: 0, depthIndex: 0, cubemapCross: false },
      new AbortController().signal,
    );
    // Center pixel of +X face is reddish (R > G, R > B)
    const center = (16 * 32 + 16) * 4;
    expect(face0.rgba8![center]!).toBeGreaterThan(face0.rgba8![center + 1]! + 50);

    const cross = await decodeTextureSurface(
      info,
      makeRangeReader(bytes),
      { mipLevel: 0, faceIndex: 0, layerIndex: 0, depthIndex: 0, cubemapCross: true },
      new AbortController().signal,
    );
    expect(cross.width).toBe(128);
    expect(cross.height).toBe(96);
    expect(cross.isCubemapCross).toBe(true);
  });

  it("decodes ZLIB-supercompressed KTX2 BC7 texture and parses KVD metadata", async () => {
    const bytes = loadExampleBytes("gradient-bc7.ktx2");
    const info = parseGpuTextureHeaderBytes(bytes, bytes.byteLength)!;
    expect(info.container).toBe("ktx2");
    expect(info.format.id).toBe("BC7_UNORM");
    expect(info.supercompression).toBe("zlib");
    expect(info.mipCount).toBe(2);
    expect(info.metadata.find((m) => m.key === "KTXwriter")?.value).toBe("anyfile-gpu-texture-generator");

    const mip0 = await decodeTextureSurface(
      info,
      makeRangeReader(bytes),
      { mipLevel: 0, faceIndex: 0, layerIndex: 0, depthIndex: 0, cubemapCross: false },
      new AbortController().signal,
    );
    expect(mip0.width).toBe(32);
    expect(mip0.height).toBe(32);
    expect(mip0.rgba8!.some((v, idx) => idx % 4 === 2 && v > 150)).toBe(true);
  });

  it("decodes KTX 1.1 RGBA8 texture and supports channel inspection modes", async () => {
    const bytes = loadExampleBytes("pattern-rgba8.ktx");
    const info = parseGpuTextureHeaderBytes(bytes, bytes.byteLength)!;
    expect(info.container).toBe("ktx1");
    expect(info.mipCount).toBe(3);
    expect(info.metadata.find((m) => m.key === "KTXorientation")?.value).toBe("S=r,T=d");

    const surface = await decodeTextureSurface(
      info,
      makeRangeReader(bytes),
      { mipLevel: 0, faceIndex: 0, layerIndex: 0, depthIndex: 0, cubemapCross: false },
      new AbortController().signal,
    );
    const rOnly = renderSurfaceToRgba8(surface, "r");
    expect(rOnly[0]).toBe(rOnly[1]);
    expect(rOnly[1]).toBe(rOnly[2]);
    expect(rOnly[3]).toBe(255);

    const normal = renderSurfaceToRgba8(surface, "normal");
    expect(normal[3]).toBe(255);
  });

  it("decodes BC1-BC5, BC6H, BC7, ETC2/EAC, and uncompressed HDR/LDR blocks accurately", () => {
    // BC1 solid red block
    const bc1 = new Uint8Array([0x00, 0xf8, 0x00, 0x00, 0, 0, 0, 0]);
    const out1 = decodeBc1(bc1, 4, 4);
    expect(out1[0]).toBe(255);
    expect(out1[1]).toBe(0);
    expect(out1[2]).toBe(0);
    expect(out1[3]).toBe(255);

    // BC2 explicit alpha = 0x8 -> 0x88
    const bc2 = new Uint8Array(16);
    bc2.fill(0x88, 0, 8);
    bc2.set(bc1, 8);
    const out2 = decodeBc2(bc2, 4, 4);
    expect(out2[3]).toBe(0x88);

    // BC3 interpolated alpha
    const bc3 = new Uint8Array(16);
    bc3[0] = 200;
    bc3[1] = 100;
    bc3.set(bc1, 8);
    const out3 = decodeBc3(bc3, 4, 4);
    expect(out3[3]).toBe(200);

    // BC4 & BC5
    const bc4 = new Uint8Array([180, 20, 0, 0, 0, 0, 0, 0]);
    expect(decodeBc4(bc4, 4, 4, false)[0]).toBe(180);
    const bc5 = new Uint8Array([...bc4, 90, 10, 0, 0, 0, 0, 0, 0]);
    const out5 = decodeBc5(bc5, 4, 4, false);
    expect(out5[0]).toBe(180);
    expect(out5[1]).toBe(90);

    // BC6H mode 10 (1-subset 10-bit untransformed) & BC7 reserved mode
    const bc6h = new Uint8Array(16);
    bc6h[0] = 3 | (0x1f << 5); // mode 10
    const out6 = decodeBc6h(bc6h, 4, 4, false);
    expect(out6.length).toBe(64);
    expect(out6[3]).toBe(1);

    const bc7Zero = new Uint8Array(16);
    expect(decodeBc7(bc7Zero, 4, 4)[3]).toBe(0);

    // ETC2 RGB8 & EAC R11
    const etcBlock = new Uint8Array(8);
    expect(decodeEtc(etcBlock, 4, 4, "etc2-rgb", false)[3]).toBe(255);
    expect(decodeEtc(etcBlock, 4, 4, "eac-r11", false)[3]).toBe(255);

    // Uncompressed LDR BGRA8 & HDR RGBA32F
    const bgra = new Uint8Array([10, 20, 30, 255]);
    const outBgra = decodeUncompressedLdr(bgra, 1, 1, "bgra8");
    expect([outBgra[0], outBgra[1], outBgra[2], outBgra[3]]).toEqual([30, 20, 10, 255]);

    const f32 = new Float32Array([2.0, 0.5, 0.25, 1.0]);
    const outHdr = decodeUncompressedHdr(new Uint8Array(f32.buffer), 1, 1, "rgba32f");
    expect(outHdr[0]).toBeCloseTo(2.0);
  });
});

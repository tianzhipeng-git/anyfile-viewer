// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LoadingManager, ObjectLoader } from "three";
import { disposeObject, inspectObject } from "@anyfile/rendering-3d";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";
import { decodeKtx2ToRgba, isKtx2Bytes, ktx2DimensionsFromBytes } from "./gltf-ktx2";
import { parseGltfStreaming } from "./gltf-parse";
import { imagePixelsFromBytes } from "./image-budget";
import { attachTransferableGeometries } from "./transfer-geometry";

const EXAMPLES = resolve(__dirname, "../examples");
const vendor = createNodeVendorAssets();

function exampleBytes(name: string): ArrayBuffer {
  const bytes = readFileSync(resolve(EXAMPLES, name));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function packGlb(gltfJson: unknown, binBytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltfJson));
  const jsonPad = (4 - (jsonRaw.length % 4)) % 4;
  const jsonChunk = new Uint8Array(jsonRaw.length + jsonPad);
  jsonChunk.set(jsonRaw);
  jsonChunk.fill(0x20, jsonRaw.length);

  const binPad = (4 - (binBytes.length % 4)) % 4;
  const binChunk = new Uint8Array(binBytes.length + binPad);
  binChunk.set(binBytes);

  const totalLen = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const out = new Uint8Array(totalLen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);
  dv.setUint32(12, jsonChunk.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonChunk, 20);
  const binOff = 20 + jsonChunk.length;
  dv.setUint32(binOff, binChunk.length, true);
  dv.setUint32(binOff + 4, 0x004e4942, true);
  out.set(binChunk, binOff + 8);
  return out;
}

describe("glTF/GLB compression extensions (Draco, Meshopt, KTX2)", () => {
  it("decodes KHR_draco_mesh_compression geometry from tetra-draco.glb", async () => {
    const { result, transferables } = await parseGltfStreaming(
      new Blob([exampleBytes("tetra-draco.glb")]),
      async () => { throw new Error("Unexpected external buffer"); },
      { vendor },
    );
    expect(result.geometries.length).toBeGreaterThan(0);
    expect(transferables.length).toBeGreaterThan(0);

    const root = new ObjectLoader(new LoadingManager()).parse(result.json);
    attachTransferableGeometries(root, result.geometries);
    try {
      const stats = inspectObject(root);
      expect(stats.triangles).toBe(4);
      expect(stats.size.x).toBeCloseTo(1, 2);
      expect(stats.size.y).toBeCloseTo(1, 2);
      expect(stats.size.z).toBeCloseTo(1, 2);
    } finally {
      disposeObject(root);
    }
  });

  it("decodes EXT_meshopt_compression attributes, indices, and fallback buffer from tetra-meshopt.glb", async () => {
    const { result, transferables } = await parseGltfStreaming(
      new Blob([exampleBytes("tetra-meshopt.glb")]),
      async () => { throw new Error("Unexpected external buffer"); },
    );
    expect(result.geometries.length).toBeGreaterThan(0);
    expect(transferables.length).toBeGreaterThan(0);

    const root = new ObjectLoader(new LoadingManager()).parse(result.json);
    attachTransferableGeometries(root, result.geometries);
    try {
      const stats = inspectObject(root);
      expect(stats.triangles).toBe(4);
      expect(stats.size.toArray()).toEqual([1, 1, 1]);
    } finally {
      disposeObject(root);
    }
  });

  it("promotes KHR_texture_basisu and transcodes UASTC KTX2 textures to RGBA", async () => {
    const { result } = await parseGltfStreaming(
      new Blob([exampleBytes("textured-ktx2.glb")]),
      async () => { throw new Error("Unexpected external buffer"); },
    );
    expect(result.missingImages).toBe(0);
    expect(result.images).toHaveLength(1);
    const ktx2Blob = result.images[0]!.blob!;
    const ktx2Bytes = new Uint8Array(await ktx2Blob.arrayBuffer());
    expect(isKtx2Bytes(ktx2Bytes)).toBe(true);
    expect(ktx2DimensionsFromBytes(ktx2Bytes)).toEqual({ width: 4, height: 4 });
    expect(imagePixelsFromBytes(ktx2Bytes)).toBe(16);

    const decoded = await decodeKtx2ToRgba(ktx2Bytes, vendor);
    expect(decoded.width).toBe(4);
    expect(decoded.height).toBe(4);
    expect(decoded.data.byteLength).toBe(4 * 4 * 4);
    // UASTC mode 8 solid color block (RGBA = 0x20, 0x80, 0xE0, 0xFF)
    expect(decoded.data[0]).toBe(0x20);
    expect(decoded.data[1]).toBe(0x80);
    expect(decoded.data[2]).toBe(0xe0);
    expect(decoded.data[3]).toBe(0xff);
  });

  it("rejects oversized Meshopt bufferView declarations before allocating", async () => {
    const glb = packGlb(
      {
        asset: { version: "2.0" },
        extensionsUsed: ["EXT_meshopt_compression"],
        extensionsRequired: ["EXT_meshopt_compression"],
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
        bufferViews: [{
          buffer: 1,
          byteLength: 36,
          extensions: {
            EXT_meshopt_compression: {
              buffer: 0,
              byteOffset: 0,
              byteLength: 4,
              byteStride: 16,
              count: 20_000_000,
              mode: "ATTRIBUTES",
            },
          },
        }],
        buffers: [
          { byteLength: 4 },
          { byteLength: 36, extensions: { EXT_meshopt_compression: { fallback: true } } },
        ],
      },
      new Uint8Array([0, 0, 0, 0]),
    );
    await expect(
      parseGltfStreaming(new Blob([glb]), async () => { throw new Error("Unexpected"); }),
    ).rejects.toThrow(RangeError);
  });

  it("rejects invalid Draco payloads and oversized KTX2 headers", async () => {
    const badDraco = packGlb(
      {
        asset: { version: "2.0" },
        extensionsUsed: ["KHR_draco_mesh_compression"],
        extensionsRequired: ["KHR_draco_mesh_compression"],
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [{
          primitives: [{
            attributes: { POSITION: 0 },
            extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } },
          }],
        }],
        accessors: [{ componentType: 5126, count: 3, type: "VEC3" }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 8 }],
        buffers: [{ byteLength: 8 }],
      },
      new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
    );
    await expect(
      parseGltfStreaming(new Blob([badDraco]), async () => { throw new Error("Unexpected"); }, { vendor }),
    ).rejects.toThrow();

    // KTX2 header claiming 16384x16384 pixels exceeds 8192 dimension budget
    const hugeKtx2 = new Uint8Array(28);
    hugeKtx2.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const dv = new DataView(hugeKtx2.buffer);
    dv.setUint32(20, 16384, true);
    dv.setUint32(24, 16384, true);
    await expect(decodeKtx2ToRgba(hugeKtx2, vendor)).rejects.toThrow(RangeError);
    expect(() => imagePixelsFromBytes(hugeKtx2)).toThrow(RangeError);
  });
});

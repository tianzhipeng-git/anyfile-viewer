import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { Points } from "three";
import { disposeObject, inspectObject } from "@anyfile/rendering-3d";
import type { OpenViewerContext, WorkspaceReader } from "@anyfile/viewer-protocol";
import { parseObjStreaming } from "./obj-parse";
import { buildObjDocument } from "./obj";
import { parseOffStreaming } from "./off-parse";
import { buildOffDocument } from "./off";
import { parsePlyStreaming } from "./ply-parse";
import { buildPlyDocument } from "./ply";
import { parseGltfStreaming } from "./gltf-parse";
import { buildGltfDocument } from "./gltf";
import { imagePixelsFromBytes } from "./image-budget";
import { streamDaeXml } from "./dae-stream";

const examplesDir = resolve(dirname(fileURLToPath(import.meta.url)), "../examples");
const fixturesDir = resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/scenes");

function exampleBytes(name: string): ArrayBuffer {
  const buf = readFileSync(resolve(examplesDir, name));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function viewerContext(name: string, workspace?: WorkspaceReader): OpenViewerContext {
  return {
    file: new File([], name),
    container: document.createElement("div"),
    signal: new AbortController().signal,
    locale: "en",
    workspace,
    reportProgress() {},
  };
}

describe("streaming OBJ parser", () => {
  it("parses tetra.obj into transferable Float32Arrays", async () => {
    const { result, transferables } = await parseObjStreaming(new Blob([exampleBytes("tetra.obj")]));
    expect(result.primitives.length).toBe(1);
    expect(transferables.length).toBeGreaterThan(0);
    const doc = await buildObjDocument(result, viewerContext("tetra.obj"));
    try {
      const stats = inspectObject(doc.root);
      expect(stats.triangles).toBe(4);
      expect(stats.size.toArray()).toEqual([1, 1, 1]);
    } finally {
      disposeObject(doc.root);
    }
  });

  it("supports negative indices, quads, normals, uvs, vertex colors, lines, points, and mtllib", async () => {
    const src = [
      "# comment",
      "mtllib material.mtl",
      "o Box",
      "usemtl accent",
      "v 0 0 0 1 0 0",
      "v 1 0 0 0 1 0",
      "v 1 1 0 0 0 1",
      "v 0 1 0 1 1 1",
      "vt 0 0",
      "vt 1 1",
      "vn 0 0 1",
      "f -4/1/1 -3/2/1 \\",
      "  -2/2/1 -1/1/1",
      "l 1 2 3",
      "p 1 4",
    ].join("\n");
    const { result } = await parseObjStreaming(new Blob([src]));
    expect(result.mtllibs).toEqual(["material.mtl"]);
    expect(result.primitives.map((p) => p.kind)).toEqual(["mesh", "line", "points"]);
    expect(result.primitives[0].positions.length).toBe(18); // 2 triangles * 3 verts * 3 floats
    expect(result.primitives[0].normals?.length).toBe(18);
    expect(result.primitives[0].uvs?.length).toBe(12);
    expect(result.primitives[0].colors?.length).toBe(18);

    const workspace: WorkspaceReader = {
      async open(path) {
        if (path === "material.mtl") return new File([exampleBytes("material.mtl")], "material.mtl");
        return null;
      },
      async *list() {},
    };
    const doc = await buildObjDocument(result, viewerContext("box.obj", workspace));
    try {
      expect(doc.description).toBeUndefined();
      expect(doc.root.children.length).toBe(3);
    } finally {
      disposeObject(doc.root);
    }
  });

  it("enforces polygon expansion, draw group, and line length budgets", async () => {
    await expect(parseObjStreaming(new TextEncoder().encode("v 0 0 0\nf 1 1 1\n").buffer)).resolves.toBeDefined();
    await expect(parseObjStreaming(new TextEncoder().encode("v 0 0 0\n" + ("f " + "1 ".repeat(1000) + "\n").repeat(1003)).buffer)).rejects.toThrow(RangeError);
    await expect(parseObjStreaming(new TextEncoder().encode("g x\n".repeat(4097)).buffer)).rejects.toThrow(RangeError);
    await expect(parseObjStreaming(new TextEncoder().encode("f " + "1 ".repeat(40000)).buffer)).rejects.toThrow(RangeError);
    await expect(parseObjStreaming(new TextEncoder().encode("f " + ("1 ".repeat(1000) + "\\\n").repeat(40)).buffer)).rejects.toThrow(RangeError);
  });
});

describe("streaming OFF parser", () => {
  it("parses tetra.off from a Blob into transferable TypedArrays", async () => {
    const { result, transferables } = await parseOffStreaming(new Blob([exampleBytes("tetra.off")]));
    expect(transferables).toHaveLength(2);
    const doc = buildOffDocument(result);
    try {
      const stats = inspectObject(doc.root);
      expect(stats.triangles).toBe(4);
      expect(stats.size.toArray()).toEqual([1, 1, 1]);
    } finally {
      disposeObject(doc.root);
    }
  });

  it("handles comments, quads, and rejects invalid or oversized inputs", async () => {
    const quad = "OFF\n# quad\n4 1 0\n0 0 0\n1 0 0\n1 1 0\n0 1 0\n4 0 1 2 3\n";
    const { result } = await parseOffStreaming(new Blob([quad]));
    expect([...result.indices]).toEqual([0, 1, 2, 0, 2, 3]);

    await expect(parseOffStreaming(new Blob(["BAD\n1 1 0\n"]))).rejects.toThrow();
    await expect(parseOffStreaming(new Blob(["OFF\n2000001 1 0\n"]))).rejects.toThrow(RangeError);
    await expect(parseOffStreaming(new Blob([quad + " 1.0 0.0 0.0\n"]))).rejects.toThrow("Unsupported OFF attributes");
  });
});

describe("streaming PLY parser", () => {
  it("parses ASCII tetra.ply and binary variants into transferable TypedArrays", async () => {
    for (const file of ["tetra.ply", "binary-little.ply", "binary-big.ply"]) {
      const { result, transferables } = await parsePlyStreaming(new Blob([exampleBytes(file)]));
      expect(transferables.length).toBeGreaterThanOrEqual(2);
      const doc = buildPlyDocument(result);
      try {
        const stats = inspectObject(doc.root);
        expect(stats.triangles).toBe(4);
        expect(stats.size.toArray()).toEqual([1, 1, 1]);
      } finally {
        disposeObject(doc.root);
      }
    }
  });

  it("renders vertex-only PLY as Points with vertex colors and rejects oversized headers", async () => {
    const cloud = [
      "ply",
      "format ascii 1.0",
      "element vertex 2",
      "property float x",
      "property float y",
      "property float z",
      "property uchar red",
      "property uchar green",
      "property uchar blue",
      "end_header",
      "0 0 0 255 0 0",
      "1 2 3 0 255 0",
    ].join("\n");
    const { result } = await parsePlyStreaming(new Blob([cloud]));
    expect(result.indices).toBeUndefined();
    expect(result.colors).toBeInstanceOf(Float32Array);
    expect(result.colors![0]).toBeCloseTo(1);
    const doc = buildPlyDocument(result);
    try {
      expect(doc.root.children[0]).toBeInstanceOf(Points);
    } finally {
      disposeObject(doc.root);
    }

    const huge = "ply\nformat ascii 1.0\nelement vertex 2000001\nproperty float x\nproperty float y\nproperty float z\nend_header\n";
    await expect(parsePlyStreaming(new Blob([huge]))).rejects.toThrow(RangeError);
  });
});

describe("worker glTF/GLB parser", () => {
  it("parses tetra.glb with transferable TypedArray geometries", async () => {
    const { result, transferables } = await parseGltfStreaming(new Blob([exampleBytes("tetra.glb")]), async () => {
      throw new Error("Unexpected external buffer");
    });
    expect(result.geometries.length).toBeGreaterThan(0);
    expect(transferables.length).toBeGreaterThan(0);
    const doc = await buildGltfDocument(result, viewerContext("tetra.glb"));
    try {
      const stats = inspectObject(doc.root);
      expect(stats.triangles).toBe(4);
      expect(stats.size.toArray()).toEqual([1, 1, 1]);
    } finally {
      disposeObject(doc.root);
    }
  });

  it("resolves external .bin buffers for tetra.gltf and preserves animations in animated.gltf", async () => {
    const { result: tetra } = await parseGltfStreaming(new Blob([exampleBytes("tetra.gltf")]), async (uri) => {
      expect(uri).toBe("tetra.bin");
      return exampleBytes("tetra.bin");
    });
    const tetraDoc = await buildGltfDocument(tetra, viewerContext("tetra.gltf"));
    try {
      expect(inspectObject(tetraDoc.root).triangles).toBe(4);
    } finally {
      disposeObject(tetraDoc.root);
    }

    const { result: animated } = await parseGltfStreaming(new Blob([exampleBytes("animated.gltf")]), async () => {
      throw new Error("Unexpected external buffer");
    });
    const animDoc = await buildGltfDocument(animated, viewerContext("animated.gltf"));
    try {
      expect(animDoc.animations?.length).toBeGreaterThan(0);
    } finally {
      disposeObject(animDoc.root);
    }
  });

  it("reports missing textures without failing geometry", async () => {
    const { result } = await parseGltfStreaming(new Blob([exampleBytes("missing-texture.gltf")]), async () => {
      throw new Error("Unexpected external buffer");
    });
    const doc = await buildGltfDocument(result, viewerContext("missing-texture.gltf"));
    try {
      expect(doc.description).toContain("textures");
      expect(inspectObject(doc.root).triangles).toBeGreaterThan(0);
    } finally {
      disposeObject(doc.root);
    }
  });

  it("handles NUL-padded JSON, trailing bytes, unknown chunks, empty buffer URI, EXT_texture_webp and KHR_texture_transform", async () => {
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const uv = new Float32Array([0, 0, 1, 0, 0, 1]);
    // Minimal 1x1 lossless WebP (VP8L) header + payload
    const webp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
      0x56, 0x50, 0x38, 0x4c, 0x0e, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00,
      0x00, 0x07, 0x10, 0x11, 0x11, 0x88, 0x88, 0xfe, 0x07, 0x00,
    ]);
    expect(imagePixelsFromBytes(webp)).toBe(1);

    const binLenRaw = pos.byteLength + uv.byteLength + webp.byteLength;
    const binPad = (4 - (binLenRaw % 4)) % 4;
    const bin = new Uint8Array(binLenRaw + binPad);
    bin.set(new Uint8Array(pos.buffer), 0);
    bin.set(new Uint8Array(uv.buffer), pos.byteLength);
    bin.set(webp, pos.byteLength + uv.byteLength);

    const gltf = {
      asset: { version: "2.0.0" },
      extensionsUsed: ["EXT_texture_webp", "KHR_texture_transform"],
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
      materials: [{
        pbrMetallicRoughness: {
          baseColorTexture: {
            index: 0,
            extensions: { KHR_texture_transform: { offset: [0.1, 0.2], scale: [2, 2] } },
          },
        },
      }],
      textures: [{ extensions: { EXT_texture_webp: { source: 0 } } }],
      images: [{ bufferView: 2, mimeType: "image/webp" }],
      buffers: [{ uri: "", byteLength: binLenRaw }],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
        { buffer: 0, byteOffset: pos.byteLength, byteLength: uv.byteLength },
        { buffer: 0, byteOffset: pos.byteLength + uv.byteLength, byteLength: webp.byteLength },
      ],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
        { bufferView: 1, componentType: 5126, count: 3, type: "VEC2" },
      ],
    };

    // Build GLB with NUL-padded JSON, an unknown vendor chunk before BIN, and 4 trailing padding bytes
    const jsonRaw = new TextEncoder().encode(JSON.stringify(gltf));
    const jsonPad = (4 - (jsonRaw.length % 4)) % 4;
    const jsonLen = jsonRaw.length + jsonPad;
    const extraChunkLen = 4;
    const declaredLength = 12 + 8 + jsonLen + 8 + extraChunkLen + 8 + bin.length;
    const out = new Uint8Array(declaredLength + 4);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546c67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, declaredLength, true);
    dv.setUint32(12, jsonLen, true);
    dv.setUint32(16, 0x4e4f534a, true);
    out.set(jsonRaw, 20); // NUL bytes remain for padding
    const extraOff = 20 + jsonLen;
    dv.setUint32(extraOff, extraChunkLen, true);
    dv.setUint32(extraOff + 4, 0x54534554, true); // unknown "TEST" chunk
    const binOff = extraOff + 8 + extraChunkLen;
    dv.setUint32(binOff, bin.length, true);
    dv.setUint32(binOff + 4, 0x004e4942, true);
    out.set(bin, binOff + 8);

    const { result } = await parseGltfStreaming(new Blob([out]), async () => {
      throw new Error("Unexpected external buffer");
    });
    expect(result.missingImages).toBe(0);
    expect(result.images).toHaveLength(1);
    expect(result.images[0].blob?.type).toBe("image/webp");
    expect(result.geometries).toHaveLength(1);
  });
});

describe("streaming DAE float_array extractor", () => {
  it("extracts float_array payloads into Float32Arrays without keeping float text in XML", async () => {
    const bytes = readFileSync(resolve(fixturesDir, "room.dae"));
    const streamed = await streamDaeXml(new Blob([bytes]));
    expect(streamed.floatArrays.size).toBe(10);
    expect(streamed.xml).toContain("__AF_FA_0__");
    expect(streamed.xml).not.toContain("-300.0 -200.0");
    const first = streamed.floatArrays.get("__AF_FA_0__")!;
    expect(first).toBeInstanceOf(Float32Array);
    expect(first.length).toBe(24);
    expect(first[0]).toBe(-300);
  });
});

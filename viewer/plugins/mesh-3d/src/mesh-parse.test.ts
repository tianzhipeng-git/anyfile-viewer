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

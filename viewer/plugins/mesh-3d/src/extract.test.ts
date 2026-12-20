// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";
import type { ExtractContext } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import mesh3dExtractor from "./extract";

const EXAMPLES = resolve(__dirname, "../examples");
const SCENES = resolve(__dirname, "../fixtures/scenes");
const NODE_VENDOR = createNodeVendorAssets();

function makeWorkspace(dir: string): NonNullable<ExtractContext["workspace"]> {
  return {
    async *list() {
      // empty
    },
    async open(path: string): Promise<File | null> {
      const target = resolve(dir, path);
      if (!existsSync(target)) return null;
      const bytes = new Uint8Array(readFileSync(target));
      return new File([bytes], path.split("/").pop() ?? path);
    },
  };
}

function makeContext(dir: string, name: string, withWorkspace = false): ExtractContext {
  const filePath = resolve(dir, name);
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes.slice()], name),
    ...(withWorkspace ? { workspace: makeWorkspace(dir) } : {}),
    vendor: NODE_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("mesh-3d Agent extractor", () => {
  it("passes extractor compliance across STL, OBJ, OFF, PLY, GLB, glTF, and SKP examples", async () => {
    await assertExtractorCompliance(mesh3dExtractor, [
      {
        name: "tetra.stl",
        filePath: resolve(EXAMPLES, "tetra.stl"),
        invalidBytes: new TextEncoder().encode("not an stl"),
        filter: "STL",
        smallMaxBytes: 180,
      },
      {
        name: "binary.stl",
        filePath: resolve(EXAMPLES, "binary.stl"),
        invalidBytes: new Uint8Array([1, 2, 3, 4]),
        filter: "binary",
        smallMaxBytes: 180,
      },
      {
        name: "tetra.obj",
        filePath: resolve(EXAMPLES, "tetra.obj"),
        invalidBytes: new TextEncoder().encode("not an obj"),
        filter: "OBJ",
        smallMaxBytes: 180,
      },
      {
        name: "tetra.off",
        filePath: resolve(EXAMPLES, "tetra.off"),
        invalidBytes: new TextEncoder().encode("not an off"),
        filter: "OFF",
        smallMaxBytes: 180,
      },
      {
        name: "tetra.ply",
        filePath: resolve(EXAMPLES, "tetra.ply"),
        invalidBytes: new TextEncoder().encode("not a ply"),
        filter: "ascii",
        smallMaxBytes: 180,
      },
      {
        name: "binary-little.ply",
        filePath: resolve(EXAMPLES, "binary-little.ply"),
        invalidBytes: new TextEncoder().encode("ply\nbad\nend_header\n"),
        filter: "binary_little_endian",
        smallMaxBytes: 180,
      },
      {
        name: "tetra.glb",
        filePath: resolve(EXAMPLES, "tetra.glb"),
        invalidBytes: new TextEncoder().encode("not a glb"),
        filter: "GLB",
        smallMaxBytes: 180,
      },
      {
        name: "animated.gltf",
        filePath: resolve(EXAMPLES, "animated.gltf"),
        invalidBytes: new TextEncoder().encode("{not json"),
        filter: "GLTF",
        smallMaxBytes: 180,
      },
      {
        name: "chair-and-table.skp",
        filePath: resolve(EXAMPLES, "chair-and-table.skp"),
        invalidBytes: new TextEncoder().encode("not a skp"),
        filter: "SKP",
        smallMaxBytes: 180,
      },
      {
        name: "model-v25.skp",
        filePath: resolve(EXAMPLES, "model-v25.skp"),
        invalidBytes: new TextEncoder().encode("bad skp"),
        filter: "SKP",
        smallMaxBytes: 180,
      },
      {
        name: "room-ascii.fbx",
        filePath: resolve(SCENES, "room-ascii.fbx"),
        invalidBytes: new TextEncoder().encode("not an fbx"),
        filter: "FBX",
        smallMaxBytes: 180,
      },
      {
        name: "room-binary.fbx",
        filePath: resolve(SCENES, "room-binary.fbx"),
        invalidBytes: new TextEncoder().encode("Kaydara FBX Binary  \0\x1a\0bad"),
        filter: "FBX",
        smallMaxBytes: 180,
      },
      {
        name: "room.dae",
        filePath: resolve(SCENES, "room.dae"),
        invalidBytes: new TextEncoder().encode("<notcollada/>"),
        filter: "DAE",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts animations from animated.gltf", async () => {
    const ctx = makeContext(EXAMPLES, "animated.gltf");
    const inspected = await mesh3dExtractor.inspect(ctx);
    expect(inspected.metadata.format).toBe("gltf");
    expect(inspected.metadata.gltfVersion).toBe("2.0");
    expect(Number(inspected.metadata.animationCount)).toBeGreaterThan(0);
    expect(inspected.targets.map((t) => t.id)).toContain("animations");

    const anims = await mesh3dExtractor.read(ctx, { target: "animations", maxBytes: 4096 });
    expect(anims.content).toContain("# Animations");
  });

  it("resolves workspace-backed material.obj + material.mtl", async () => {
    const ctx = makeContext(EXAMPLES, "material.obj", true);
    const inspected = await mesh3dExtractor.inspect(ctx);
    expect(inspected.metadata.format).toBe("obj");
    expect(Number(inspected.metadata.materialCount)).toBeGreaterThan(0);
    expect(inspected.targets.map((t) => t.id)).toContain("materials");

    const mats = await mesh3dExtractor.read(ctx, { target: "materials", maxBytes: 4096 });
    expect(mats.content).toContain("# Materials");
    expect(mats.content).toContain("MTL");
  });

  it("resolves workspace-backed tetra.gltf + tetra.bin", async () => {
    const ctx = makeContext(EXAMPLES, "tetra.gltf", true);
    const inspected = await mesh3dExtractor.inspect(ctx);
    expect(inspected.metadata.format).toBe("gltf");
    expect(inspected.metadata.totalTriangles).toBe(4);
    expect(inspected.metadata.bounds).toBeDefined();

    const meshes = await mesh3dExtractor.read(ctx, { target: "meshes", maxBytes: 4096 });
    expect(meshes.content).toContain("# Meshes");
  });

  it("extracts SKP hierarchy, layers, and materials without GLB round-trip", async () => {
    const ctx = makeContext(EXAMPLES, "model-v25.skp");
    const inspected = await mesh3dExtractor.inspect(ctx);
    expect(inspected.metadata.format).toBe("skp");
    expect(Number(inspected.metadata.totalTriangles)).toBeGreaterThan(0);
    expect(Number(inspected.metadata.layerCount)).toBeGreaterThan(0);
    expect(inspected.targets.map((t) => t.id)).toContain("layers");

    const layers = await mesh3dExtractor.read(ctx, { target: "layers", maxBytes: 4096 });
    expect(layers.content).toContain("# Layers");
  });

  it("extracts FBX (ASCII & binary) and DAE (COLLADA) scenes", async () => {
    for (const file of ["room-ascii.fbx", "room-binary.fbx", "room.dae"]) {
      const ctx = makeContext(SCENES, file);
      const inspected = await mesh3dExtractor.inspect(ctx);
      expect(inspected.metadata.format).toBe(file.endsWith(".dae") ? "dae" : "fbx");
      expect(Number(inspected.metadata.meshCount)).toBeGreaterThan(0);
      expect(Number(inspected.metadata.totalTriangles)).toBeGreaterThan(0);
      expect(inspected.metadata.bounds).toBeDefined();

      const hierarchy = await mesh3dExtractor.read(ctx, { target: "hierarchy", maxBytes: 8192 });
      expect(hierarchy.content).toContain("# Scene Hierarchy");
    }
  });

  it("extracts Draco, Meshopt, and KTX2 compressed GLB scenes", async () => {
    for (const [file, expectedTris, expectedExt] of [
      ["tetra-draco.glb", 4, "KHR_draco_mesh_compression"],
      ["tetra-meshopt.glb", 4, "EXT_meshopt_compression"],
      ["textured-ktx2.glb", 1, "KHR_texture_basisu"],
    ] as const) {
      const ctx = makeContext(EXAMPLES, file);
      const inspected = await mesh3dExtractor.inspect(ctx);
      expect(inspected.metadata.format).toBe("glb");
      expect(inspected.metadata.totalTriangles).toBe(expectedTris);
      expect(inspected.metadata.extensionsUsed).toContain(expectedExt);
      expect(inspected.metadata.bounds).toBeDefined();
    }
  });
});

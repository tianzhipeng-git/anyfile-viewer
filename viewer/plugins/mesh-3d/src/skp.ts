import { unzipSync } from "fflate";
import { buildInstancedScene, toInstancedGLB, type InstancedScene } from "openskp";
import { MAX_TEXTURE_PIXELS, imagePixelsFromBytes } from "./image-budget";
import { isSkp } from "./skp-header";
import { checkSkpLimit } from "./skp-limits";

const MIB = 1024 * 1024;
const MAX_INPUT_MIB = 512;
const MAX_ENTRIES = 8192;
const MAX_ENTRY_MIB = 768;
const MAX_EXPANDED_MIB = 1024;
const MAX_NODES = 16_384;
const MAX_DRAWS = 16_384;
const MAX_PRIMITIVES = 16_384;
const MAX_GEOMETRY_MIB = 256;
const MAX_OUTPUT_MIB = 256;
const MAX_TEXTURES = 512;
const MAX_TEXTURE_MIB = 16;

function isOpenSkpWantedEntry(name: string) {
  const lower = name.toLowerCase();
  return lower === "model.dat" || lower.endsWith("/model.dat") || lower === "meta/meta.dat"
    || lower.endsWith(".xml") || lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
    || lower.includes("material");
}

// Inspect the same embedded ZIP that OpenSKP reads, without inflating entries.
export function validateSkpInput(bytes: Uint8Array) {
  checkSkpLimit("input", bytes.byteLength / MIB, MAX_INPUT_MIB, "MiB");
  if (!isSkp(bytes)) throw new Error("Invalid SKP header");
  let zipOffset = -1;
  for (let i = 0; i + 4 <= Math.min(256, bytes.length); i++) {
    if (bytes[i] === 80 && bytes[i + 1] === 75 && bytes[i + 2] === 3 && bytes[i + 3] === 4) { zipOffset = i; break; }
  }
  if (zipOffset < 0) {
    if (!new TextDecoder().decode(bytes.subarray(0, 512)).includes("CVersionMap")) throw new Error("Unsupported SKP container");
    return;
  }
  let expanded = 0, entries = 0;
  unzipSync(bytes.subarray(zipOffset), { filter(entry) {
    checkSkpLimit("entries", ++entries, MAX_ENTRIES);
    if (isOpenSkpWantedEntry(entry.name)) {
      expanded += entry.originalSize;
      checkSkpLimit("entry", entry.originalSize / MIB, MAX_ENTRY_MIB, "MiB");
      checkSkpLimit("expanded", expanded / MIB, MAX_EXPANDED_MIB, "MiB");
    }
    return false;
  } });
}

function texturesWithinBudget(scene: InstancedScene, geometryBytes: number) {
  if (scene.textures.length > MAX_TEXTURES) return false;
  let totalBytes = geometryBytes;
  let totalPixels = 0;
  for (const texture of scene.textures) {
    if (texture.data.byteLength > MAX_TEXTURE_MIB * MIB) return false;
    totalBytes += texture.data.byteLength;
    if (totalBytes > MAX_OUTPUT_MIB * MIB) return false;
    try {
      totalPixels += imagePixelsFromBytes(texture.data.subarray(0, 256 * 1024));
    } catch (error) {
      if (error instanceof RangeError) return false;
      // Non-PNG/JPEG textures are skipped downstream by the glTF loader.
    }
    if (totalPixels > MAX_TEXTURE_PIXELS) return false;
  }
  return true;
}

export function validateSkpScene(scene: InstancedScene): { includeTextures: boolean } {
  let vertices = 0, bytes = 0, primitives = 0;
  checkSkpLimit("materials", scene.gltfMaterials.length, 4096);
  const drawsByResource = new Map<string, number>();
  for (const resource of scene.meshResources) {
    drawsByResource.set(resource.id, resource.primitives.length);
    for (const primitive of resource.primitives) {
      vertices += primitive.positions.length / 3;
      bytes += primitive.positions.byteLength + primitive.normals.byteLength + primitive.uvs.byteLength + primitive.indices.byteLength;
      checkSkpLimit("primitives", ++primitives, MAX_PRIMITIVES);
      checkSkpLimit("vertices", vertices, 6_000_000);
      checkSkpLimit("geometry", bytes / MIB, MAX_GEOMETRY_MIB, "MiB");
    }
  }
  if (!vertices) throw new Error("Empty SKP scene");
  let nodes = 0, draws = 0;
  const pending = [{ node: scene.sceneHierarchy, depth: 0 }];
  while (pending.length) {
    const { node, depth } = pending.pop()!;
    draws += node.meshResourceId ? drawsByResource.get(node.meshResourceId) ?? 0 : 0;
    checkSkpLimit("nodes", ++nodes, MAX_NODES);
    checkSkpLimit("draws", draws, MAX_DRAWS);
    checkSkpLimit("depth", depth, 64);
    for (const child of node.children) pending.push({ node: child, depth: depth + 1 });
  }
  return { includeTextures: texturesWithinBudget(scene, bytes) };
}

export interface ParsedSkpGlb {
  glb: ArrayBuffer;
  texturesOmitted: boolean;
}

export function parseSkpForViewer(buffer: ArrayBuffer): ParsedSkpGlb {
  validateSkpInput(new Uint8Array(buffer));
  const scene = buildInstancedScene(buffer, {
    respectEdgeVisibility: true,
    includeCurveSets: false,
    onProgress({ stage, current, total }) {
      const limit = stage === "build_scene" || stage === "legacy_defs" ? MAX_NODES : 2_000_000;
      checkSkpLimit("records", Math.max(current, total), limit);
    },
  });
  const { includeTextures } = validateSkpScene(scene);
  let texturesOmitted = !includeTextures;
  let glb = toInstancedGLB(scene, { textures: includeTextures });
  if (includeTextures && glb.byteLength / MIB > MAX_OUTPUT_MIB) {
    glb = toInstancedGLB(scene, { textures: false });
    texturesOmitted = true;
  }
  checkSkpLimit("output", glb.byteLength / MIB, MAX_OUTPUT_MIB, "MiB");
  return { glb: glb.buffer as ArrayBuffer, texturesOmitted };
}

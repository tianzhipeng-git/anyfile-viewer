import { unzipSync } from "fflate";
import { buildInstancedScene, type InstancedScene, type ProgressInfo } from "openskp";
import { MAX_TEXTURE_PIXELS, imagePixelsFromBytes } from "./image-budget";
import { isSkp } from "./skp-header";
import { checkSkpLimit } from "./skp-limits";

const MIB = 1024 * 1024;

export const SKP_LIMITS = {
  inputMiB: 512,
  entries: 16_384,
  entryMiB: 768,
  expandedMiB: 1024,
  materials: 8_192,
  nodes: 100_000,
  draws: 16_384,
  primitives: 32_768,
  vertices: 6_000_000,
  geometryMiB: 256,
  textureTotalMiB: 256,
  textures: 512,
  textureMiB: 16,
  depth: 64,
  records: 4_000_000,
} as const;

export interface TransferableSkpPrimitive {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array | Uint16Array;
  materialIndex: number;
}

export interface TransferableSkpMeshResource {
  id: string;
  name: string;
  primitives: TransferableSkpPrimitive[];
  /** Column-major 4x4 world matrices with det >= 0 (length = 16 * count). */
  matrices: Float32Array;
  /** Column-major 4x4 world matrices with det < 0, pre-multiplied by diag(-1, 1, 1) so det > 0. */
  mirroredMatrices?: Float32Array;
}

export interface TransferableSkpMaterial {
  baseColor: [number, number, number, number];
  metallic: number;
  roughness: number;
  doubleSided: boolean;
  alphaMode: "OPAQUE" | "MASK" | "BLEND";
  alphaCutoff: number;
  textureIndex: number;
}

export interface TransferableSkpTexture {
  data: Uint8Array;
  mimeType: string;
}

export interface ParsedSkpScene {
  resources: TransferableSkpMeshResource[];
  materials: TransferableSkpMaterial[];
  textures: TransferableSkpTexture[];
  texturesOmitted: boolean;
}

const IDENTITY_MAT4 = new Float64Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]);

function isOpenSkpWantedEntry(name: string) {
  const lower = name.toLowerCase();
  return lower === "model.dat" || lower.endsWith("/model.dat") || lower === "meta/meta.dat"
    || lower.endsWith(".xml") || lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
    || lower.includes("material");
}

function findZipHeaderOffset(bytes: Uint8Array): number {
  const limit = Math.min(4096, bytes.length);
  for (let i = 0; i + 4 <= limit; i++) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x03 && bytes[i + 3] === 0x04) {
      return i;
    }
  }
  return -1;
}

export function isSkpLimitErrorMessage(message: string): boolean {
  return /safety ceiling|decompression bomb|exceed(?:s|ed|ing)?\s+(?:the\s+)?(?:\d|memory|size|limit|budget)/i.test(message);
}

// Inspect the same embedded ZIP that OpenSKP reads, without inflating entries.
export function validateSkpInput(bytes: Uint8Array) {
  checkSkpLimit("input", bytes.byteLength / MIB, SKP_LIMITS.inputMiB, "MiB");
  if (!isSkp(bytes)) throw new Error("Invalid SKP header");
  const zipOffset = findZipHeaderOffset(bytes);
  if (zipOffset < 0) {
    if (!new TextDecoder().decode(bytes.subarray(0, Math.min(1024, bytes.length))).includes("CVersionMap")) {
      throw new Error("Unsupported SKP container");
    }
    return;
  }
  let expanded = 0, entries = 0;
  unzipSync(bytes.subarray(zipOffset), { filter(entry) {
    checkSkpLimit("entries", ++entries, SKP_LIMITS.entries);
    if (isOpenSkpWantedEntry(entry.name)) {
      expanded += entry.originalSize;
      checkSkpLimit("entry", entry.originalSize / MIB, SKP_LIMITS.entryMiB, "MiB");
      checkSkpLimit("expanded", expanded / MIB, SKP_LIMITS.expandedMiB, "MiB");
    }
    return false;
  } });
}

function multiplyMat4(a: ArrayLike<number>, b: ArrayLike<number>): Float64Array {
  const out = new Float64Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4], b1 = b[col * 4 + 1], b2 = b[col * 4 + 2], b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function det3x3(m: ArrayLike<number>): number {
  return m[0] * (m[5] * m[10] - m[9] * m[6])
    - m[4] * (m[1] * m[10] - m[9] * m[2])
    + m[8] * (m[1] * m[6] - m[5] * m[2]);
}

function texturesWithinBudget(scene: InstancedScene, geometryBytes: number) {
  if (scene.textures.length > SKP_LIMITS.textures) return false;
  let totalBytes = geometryBytes;
  let totalPixels = 0;
  for (const texture of scene.textures) {
    if (texture.data.byteLength > SKP_LIMITS.textureMiB * MIB) return false;
    totalBytes += texture.data.byteLength;
    if (totalBytes > SKP_LIMITS.textureTotalMiB * MIB) return false;
    try {
      totalPixels += imagePixelsFromBytes(texture.data.subarray(0, 256 * 1024));
    } catch (error) {
      if (error instanceof RangeError) return false;
      // Non-PNG/JPEG textures are skipped downstream.
    }
    if (totalPixels > MAX_TEXTURE_PIXELS) return false;
  }
  return true;
}

function countSceneVertices(scene: InstancedScene): number {
  let vertices = 0;
  for (const resource of scene.meshResources) {
    for (const primitive of resource.primitives) vertices += primitive.positions.length / 3;
  }
  return vertices;
}

export function buildSkpInstancedScene(
  buffer: ArrayBuffer,
  onProgress?: (info: ProgressInfo) => void,
): InstancedScene {
  const handleProgress = (info: ProgressInfo) => {
    const limit = info.stage === "build_scene" || info.stage === "legacy_defs"
      ? SKP_LIMITS.nodes
      : SKP_LIMITS.records;
    checkSkpLimit("records", Math.max(info.current, info.total), limit);
    onProgress?.(info);
  };
  let scene = buildInstancedScene(buffer, {
    respectEdgeVisibility: true,
    includeCurveSets: false,
    onProgress: handleProgress,
  });
  if (countSceneVertices(scene) === 0) {
    // Fallback for files where all faces are marked hidden in SketchUp.
    scene = buildInstancedScene(buffer, {
      respectEdgeVisibility: false,
      includeCurveSets: false,
      onProgress: handleProgress,
    });
  }
  return scene;
}

export function validateSkpScene(scene: InstancedScene): { includeTextures: boolean } {
  let vertices = 0, bytes = 0, primitives = 0;
  checkSkpLimit("materials", scene.gltfMaterials.length, SKP_LIMITS.materials);
  const drawsByResource = new Map<string, number>();
  for (const resource of scene.meshResources) {
    let validPrims = 0;
    for (const primitive of resource.primitives) {
      if (primitive.positions.length === 0 || primitive.indices.length === 0) continue;
      validPrims++;
      vertices += primitive.positions.length / 3;
      bytes += primitive.positions.byteLength + primitive.normals.byteLength
        + primitive.uvs.byteLength + primitive.indices.byteLength;
      checkSkpLimit("primitives", ++primitives, SKP_LIMITS.primitives);
      checkSkpLimit("vertices", vertices, SKP_LIMITS.vertices);
      checkSkpLimit("geometry", bytes / MIB, SKP_LIMITS.geometryMiB, "MiB");
    }
    if (validPrims > 0) drawsByResource.set(resource.id, validPrims);
  }
  if (!vertices) throw new Error("Empty SKP scene");

  // InstancedMesh renders all placements of a resource in one draw per unique primitive
  // (at most 2 if a resource has both normal and mirrored placements).
  let nodes = 0;
  const usedResources = new Set<string>();
  const pending = [{ node: scene.sceneHierarchy, depth: 0 }];
  while (pending.length) {
    const { node, depth } = pending.pop()!;
    checkSkpLimit("nodes", ++nodes, SKP_LIMITS.nodes);
    checkSkpLimit("depth", depth, SKP_LIMITS.depth);
    if (node.meshResourceId && drawsByResource.has(node.meshResourceId)) {
      usedResources.add(node.meshResourceId);
    }
    for (const child of node.children) pending.push({ node: child, depth: depth + 1 });
  }
  let draws = 0;
  for (const id of usedResources) {
    draws += drawsByResource.get(id) ?? 0;
    checkSkpLimit("draws", draws, SKP_LIMITS.draws);
  }
  return { includeTextures: texturesWithinBudget(scene, bytes) };
}

function compactIndices(indices: Uint32Array, vertexCount: number): Uint32Array | Uint16Array {
  if (vertexCount <= 65_535) {
    const out = new Uint16Array(indices.length);
    out.set(indices);
    return out;
  }
  return indices;
}

interface RawGltfMaterial {
  doubleSided?: boolean;
  alphaMode?: string;
  alphaCutoff?: number;
  pbrMetallicRoughness?: {
    baseColorFactor?: number[];
    metallicFactor?: number;
    roughnessFactor?: number;
    baseColorTexture?: { index?: number };
  };
}

function extractMaterials(scene: InstancedScene, includeTextures: boolean): TransferableSkpMaterial[] {
  const textureCount = includeTextures ? scene.textures.length : 0;
  return scene.gltfMaterials.map((raw) => {
    const mat = (raw ?? {}) as RawGltfMaterial;
    const pbr = mat.pbrMetallicRoughness;
    const factor = pbr?.baseColorFactor;
    const baseColor: [number, number, number, number] = [
      factor?.[0] ?? 0.8,
      factor?.[1] ?? 0.8,
      factor?.[2] ?? 0.8,
      factor?.[3] ?? 1,
    ];
    const rawTexIdx = pbr?.baseColorTexture?.index;
    const textureIndex = includeTextures && typeof rawTexIdx === "number" && rawTexIdx >= 0 && rawTexIdx < textureCount
      ? rawTexIdx
      : -1;
    let alphaMode: "OPAQUE" | "MASK" | "BLEND" = "OPAQUE";
    if (mat.alphaMode === "BLEND" || baseColor[3] < 1) {
      alphaMode = "BLEND";
    } else if (mat.alphaMode === "MASK" && textureIndex >= 0) {
      alphaMode = "MASK";
    }
    return {
      baseColor,
      metallic: pbr?.metallicFactor ?? 0,
      roughness: pbr?.roughnessFactor ?? 0.8,
      doubleSided: Boolean(mat.doubleSided),
      alphaMode,
      alphaCutoff: mat.alphaCutoff ?? 0.5,
      textureIndex,
    };
  });
}

function packMatrices(list: Float64Array[], invertX: boolean): Float32Array {
  const out = new Float32Array(list.length * 16);
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const base = i * 16;
    if (invertX) {
      // Pre-multiply by diag(-1, 1, 1): negates row 0 (indices 0, 4, 8, 12).
      for (let j = 0; j < 16; j++) out[base + j] = (j & 3) === 0 ? -m[j] : m[j];
    } else {
      for (let j = 0; j < 16; j++) out[base + j] = m[j];
    }
  }
  return out;
}

export function convertInstancedScene(scene: InstancedScene, includeTextures: boolean): ParsedSkpScene {
  const placements = new Map<string, { positive: Float64Array[]; mirrored: Float64Array[] }>();
  const stack: { node: typeof scene.sceneHierarchy; world: Float64Array }[] = [
    {
      node: scene.sceneHierarchy,
      world: scene.sceneHierarchy.matrix.length === 16
        ? Float64Array.from(scene.sceneHierarchy.matrix)
        : IDENTITY_MAT4,
    },
  ];
  while (stack.length) {
    const { node, world } = stack.pop()!;
    if (node.meshResourceId) {
      let bucket = placements.get(node.meshResourceId);
      if (!bucket) {
        bucket = { positive: [], mirrored: [] };
        placements.set(node.meshResourceId, bucket);
      }
      if (det3x3(world) < 0) bucket.mirrored.push(world);
      else bucket.positive.push(world);
    }
    for (let i = node.children.length - 1; i >= 0; i--) {
      const child = node.children[i];
      const childWorld = child.matrix.length === 16 ? multiplyMat4(world, child.matrix) : world;
      stack.push({ node: child, world: childWorld });
    }
  }

  let draws = 0;
  const resources: TransferableSkpMeshResource[] = [];
  for (const res of scene.meshResources) {
    const bucket = placements.get(res.id);
    if (!bucket || (bucket.positive.length === 0 && bucket.mirrored.length === 0)) continue;
    const primitives: TransferableSkpPrimitive[] = [];
    for (const prim of res.primitives) {
      if (prim.positions.length === 0 || prim.indices.length === 0) continue;
      const vertexCount = prim.positions.length / 3;
      primitives.push({
        positions: prim.positions,
        normals: prim.normals,
        uvs: prim.uvs,
        indices: compactIndices(prim.indices, vertexCount),
        materialIndex: prim.materialIndex,
      });
    }
    if (primitives.length === 0) continue;
    const bucketCount = (bucket.positive.length > 0 ? 1 : 0) + (bucket.mirrored.length > 0 ? 1 : 0);
    draws += primitives.length * bucketCount;
    checkSkpLimit("draws", draws, SKP_LIMITS.draws);
    resources.push({
      id: res.id,
      name: res.definitionName || res.id,
      primitives,
      matrices: packMatrices(bucket.positive, false),
      ...(bucket.mirrored.length > 0 ? { mirroredMatrices: packMatrices(bucket.mirrored, true) } : {}),
    });
  }
  if (resources.length === 0) throw new Error("Empty SKP scene");

  const materials = extractMaterials(scene, includeTextures);
  const textures: TransferableSkpTexture[] = includeTextures
    ? scene.textures.map((tex) => ({
      data: tex.data.byteLength < tex.data.buffer.byteLength / 2 && tex.data.buffer.byteLength > MIB
        ? tex.data.slice()
        : tex.data,
      mimeType: tex.mimeType || "application/octet-stream",
    }))
    : [];

  return { resources, materials, textures, texturesOmitted: !includeTextures };
}

export function collectSkpTransferables(scene: ParsedSkpScene): Transferable[] {
  const seen = new Set<ArrayBuffer>();
  const transferables: Transferable[] = [];
  const add = (view: ArrayBufferView | undefined) => {
    if (!view) return;
    const buf = view.buffer;
    if (buf instanceof ArrayBuffer && !seen.has(buf)) {
      seen.add(buf);
      transferables.push(buf);
    }
  };
  for (const res of scene.resources) {
    add(res.matrices);
    add(res.mirroredMatrices);
    for (const prim of res.primitives) {
      add(prim.positions);
      add(prim.normals);
      add(prim.uvs);
      add(prim.indices);
    }
  }
  for (const tex of scene.textures) add(tex.data);
  return transferables;
}

export function parseSkpForViewer(
  buffer: ArrayBuffer,
  onProgress?: (info: ProgressInfo) => void,
): ParsedSkpScene {
  validateSkpInput(new Uint8Array(buffer));
  const scene = buildSkpInstancedScene(buffer, onProgress);
  const { includeTextures } = validateSkpScene(scene);
  return convertInstancedScene(scene, includeTextures);
}

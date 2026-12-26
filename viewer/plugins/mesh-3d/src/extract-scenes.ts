import {
  Box3,
  Line,
  LoadingManager,
  Mesh,
  MeshStandardMaterial,
  ObjectLoader,
  Points,
  type Material,
  type Object3D,
} from "three";
import { disposeObject } from "@anyfile/rendering-3d";
import { abortError, ViewerError, type ExtractContext, type JsonValue } from "@anyfile/viewer-protocol";
import { parseGltfStreaming } from "./gltf-parse";
import { resourcePath } from "./resources";
import { parseScene } from "./scene-parse";
import { attachTransferableGeometries, type TransferableGeometry } from "./transfer-geometry";
import { readSlice } from "./typed-buffers";
import {
  MAX_EXTRACT_RECORDS,
  makeBounds,
  type AnimationRecord,
  type Bounds3D,
  type MaterialRecord,
  type Mesh3dAnalysis,
  type Mesh3dFormat,
  type MeshRecord,
  type NodeRecord,
} from "./extract-types";

function readGltfJsonMetadata(text: string): Record<string, JsonValue> {
  try {
    const json = JSON.parse(text) as {
      asset?: { version?: unknown; generator?: unknown; copyright?: unknown };
      extensionsUsed?: unknown;
      extensionsRequired?: unknown;
    };
    const extra: Record<string, JsonValue> = {};
    if (typeof json.asset?.version === "string") extra.gltfVersion = json.asset.version;
    if (typeof json.asset?.generator === "string") extra.generator = json.asset.generator;
    if (typeof json.asset?.copyright === "string") extra.copyright = json.asset.copyright;
    if (Array.isArray(json.extensionsUsed) && json.extensionsUsed.length > 0) {
      extra.extensionsUsed = json.extensionsUsed.filter((x): x is string => typeof x === "string");
    }
    if (Array.isArray(json.extensionsRequired) && json.extensionsRequired.length > 0) {
      extra.extensionsRequired = json.extensionsRequired.filter((x): x is string => typeof x === "string");
    }
    return extra;
  } catch {
    return {};
  }
}

function analyzeThreeObject(
  root: Object3D,
  format: Mesh3dFormat,
  sizeBytes: number,
  extra: Record<string, JsonValue>,
): Mesh3dAnalysis {
  const nodes: NodeRecord[] = [];
  const meshes: MeshRecord[] = [];
  const materialMap = new Map<string, MaterialRecord>();
  let meshCount = 0;
  let totalVertices = 0;
  let totalTriangles = 0;
  let totalLines = 0;
  let totalPoints = 0;

  const recordMaterials = (matOrList: Material | Material[] | undefined): string | undefined => {
    let firstName: string | undefined;
    const list = Array.isArray(matOrList) ? matOrList : matOrList ? [matOrList] : [];
    for (const mat of list) {
      if (!mat) continue;
      const name = mat.name || `${mat.type}_${materialMap.size + 1}`;
      if (!firstName) firstName = name;
      if (!materialMap.has(mat.uuid)) {
        const rec: MaterialRecord = { name, type: mat.type, opacity: mat.opacity };
        if (mat instanceof MeshStandardMaterial) {
          rec.color = `#${mat.color.getHexString()}`;
          rec.roughness = mat.roughness;
          rec.metalness = mat.metalness;
        } else if ("color" in mat && mat.color && typeof (mat.color as { getHexString?: unknown }).getHexString === "function") {
          rec.color = `#${(mat.color as { getHexString(): string }).getHexString()}`;
        }
        materialMap.set(mat.uuid, rec);
      }
    }
    return firstName;
  };

  const walk = (obj: Object3D, depth: number) => {
    let vertices = 0;
    let triangles = 0;
    let materialName: string | undefined;

    if (obj instanceof Mesh) {
      meshCount += 1;
      const pos = obj.geometry?.getAttribute("position");
      vertices = pos ? pos.count : 0;
      const idx = obj.geometry?.getIndex();
      triangles = Math.floor((idx ? idx.count : vertices) / 3);
      totalVertices += vertices;
      totalTriangles += triangles;
      materialName = recordMaterials(obj.material);
      if (meshes.length < MAX_EXTRACT_RECORDS) {
        meshes.push({ name: obj.name || `Mesh_${meshCount}`, kind: "mesh", vertices, triangles, material: materialName });
      }
    } else if (obj instanceof Line) {
      meshCount += 1;
      const pos = obj.geometry?.getAttribute("position");
      vertices = pos ? pos.count : 0;
      const idx = obj.geometry?.getIndex();
      const segs = Math.floor((idx ? idx.count : vertices) / 2);
      totalVertices += vertices;
      totalLines += segs;
      materialName = recordMaterials(obj.material);
      if (meshes.length < MAX_EXTRACT_RECORDS) {
        meshes.push({ name: obj.name || `Line_${meshCount}`, kind: "line", vertices, triangles: 0, material: materialName });
      }
    } else if (obj instanceof Points) {
      meshCount += 1;
      const pos = obj.geometry?.getAttribute("position");
      vertices = pos ? pos.count : 0;
      totalVertices += vertices;
      totalPoints += vertices;
      materialName = recordMaterials(obj.material);
      if (meshes.length < MAX_EXTRACT_RECORDS) {
        meshes.push({ name: obj.name || `Points_${meshCount}`, kind: "points", vertices, triangles: 0, material: materialName });
      }
    }

    if (depth > 0 && nodes.length < MAX_EXTRACT_RECORDS) {
      nodes.push({
        depth: depth - 1,
        name: obj.name || `(${obj.type})`,
        type: obj.type,
        vertices,
        triangles,
        material: materialName,
      });
    }

    for (const child of obj.children) walk(child, depth + 1);
  };

  root.updateMatrixWorld(true);
  walk(root, 0);

  let bounds: Bounds3D | null = null;
  if (totalVertices > 0) {
    const box = new Box3().setFromObject(root);
    if (!box.isEmpty()) {
      bounds = makeBounds([box.min.x, box.min.y, box.min.z], [box.max.x, box.max.y, box.max.z]);
    }
  }

  const animations: AnimationRecord[] = (root.animations ?? []).map((clip, i) => ({
    name: clip.name || `Animation_${i + 1}`,
    duration: clip.duration,
    tracks: clip.tracks.length,
  }));

  const materials = [...materialMap.values()];
  return {
    format,
    sizeBytes,
    meshCount,
    totalVertices,
    totalTriangles,
    ...(totalLines > 0 ? { totalLines } : {}),
    ...(totalPoints > 0 ? { totalPoints } : {}),
    nodeCount: nodes.length,
    materialCount: materials.length,
    animationCount: animations.length,
    layerCount: 0,
    bounds,
    meshes,
    nodes,
    materials,
    animations,
    layers: [],
    extra,
  };
}

function reconstructThreeRoot(json: Parameters<ObjectLoader["parse"]>[0], geometries: TransferableGeometry[]): Object3D {
  const manager = new LoadingManager();
  manager.setURLModifier(() => {
    throw new Error("Network blocked");
  });
  const root = new ObjectLoader(manager).parse(json);
  if (geometries.length > 0) attachTransferableGeometries(root, geometries);
  return root;
}

export async function analyzeGltf(context: ExtractContext, format: "gltf" | "glb"): Promise<Mesh3dAnalysis> {
  const head = await readSlice(context.file, 0, Math.min(20, context.source.size));
  let jsonMeta: Record<string, JsonValue> = {};
  if (head.byteLength >= 20 && new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(0, true) === 0x46546c67) {
    const jsonLen = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(12, true);
    if (20 + jsonLen <= context.source.size && jsonLen <= 16 * 1024 * 1024) {
      const jsonBytes = await readSlice(context.file, 20, 20 + jsonLen);
      jsonMeta = readGltfJsonMetadata(new TextDecoder("utf-8").decode(jsonBytes).replace(/\0+$/, ""));
    }
  } else if (format === "gltf") {
    jsonMeta = readGltfJsonMetadata(await context.file.text());
  }

  const { result } = await parseGltfStreaming(context.file, async (uri) => {
    if (context.signal.aborted) throw abortError();
    const rel = resourcePath(uri);
    const file = await context.workspace?.open(rel, { signal: context.signal });
    if (!file) throw new ViewerError("missing-related-file", `Missing related glTF buffer "${uri}".`);
    return file.arrayBuffer();
  }, { vendor: context.vendor });
  if (context.signal.aborted) throw abortError();

  const extra: Record<string, JsonValue> = {
    ...jsonMeta,
    ...(result.images.length > 0 ? { textureCount: result.images.length } : {}),
    ...(result.missingImages > 0 ? { warnings: [`${result.missingImages} image reference(s) missing or invalid.`] } : {}),
  };

  const root = reconstructThreeRoot(result.json, result.geometries);
  try {
    return analyzeThreeObject(root, format, context.source.size, extra);
  } finally {
    disposeObject(root);
  }
}

export async function analyzeFbxOrDae(context: ExtractContext, format: "fbx" | "dae"): Promise<Mesh3dAnalysis> {
  const hadDomParser = "DOMParser" in globalThis && globalThis.DOMParser !== undefined;
  const prevDomParser = globalThis.DOMParser;
  if (format === "dae" && !hadDomParser) {
    const { DOMParser } = await import("linkedom/worker");
    globalThis.DOMParser = DOMParser as unknown as typeof globalThis.DOMParser;
  }
  let data: Awaited<ReturnType<typeof parseScene>>;
  try {
    data = await parseScene(context.file, format, { fetchEmbeddedTextures: false });
  } finally {
    if (format === "dae" && !hadDomParser) {
      globalThis.DOMParser = prevDomParser;
    }
  }
  if (context.signal.aborted) throw abortError();

  const extra: Record<string, JsonValue> = {
    ...(data.units ? { units: data.units } : {}),
    ...(data.images.length > 0 ? { textureCount: data.images.length } : {}),
  };

  const root = reconstructThreeRoot(data.json, data.geometries ?? []);
  try {
    return analyzeThreeObject(root, format, context.source.size, extra);
  } finally {
    disposeObject(root);
  }
}

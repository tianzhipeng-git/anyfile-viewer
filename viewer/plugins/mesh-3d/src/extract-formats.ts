import { buildInstancedScene } from "openskp";
import {
  abortError,
  readBlob,
  ViewerError,
  type ExtractContext,
  type JsonValue,
} from "@anyfile/viewer-protocol";
import { analyzeFbxOrDae, analyzeGltf } from "./extract-scenes";
import {
  boundsFromPositions,
  makeBounds,
  MAX_EXTRACT_RECORDS,
  rgbByteToHex,
  rgbFloatToHex,
  type LayerRecord,
  type MaterialRecord,
  type Mesh3dAnalysis,
  type Mesh3dFormat,
  type MeshRecord,
  type NodeRecord,
} from "./extract-types";
import { parseObjStreaming } from "./obj-parse";
import { parseOffStreaming } from "./off-parse";
import { parsePlyStreaming } from "./ply-parse";
import { resourcePath } from "./resources";
import { validateSkpInput, validateSkpScene } from "./skp";
import { checkSkpLimit } from "./skp-limits";
import { parseStl } from "./stl";
import { readSlice } from "./typed-buffers";

export type { Mesh3dAnalysis, Mesh3dFormat } from "./extract-types";

const SUPPORTED_FORMATS = new Set<string>(["stl", "obj", "ply", "off", "gltf", "glb", "fbx", "dae", "skp"]);

function inputLimitBytes(format: Mesh3dFormat): number {
  if (format === "obj" || format === "skp") return 256 * 1024 * 1024;
  return 128 * 1024 * 1024;
}

function parseMtlText(text: string): MaterialRecord[] {
  const materials: MaterialRecord[] = [];
  let current: MaterialRecord | undefined;
  for (const rawLine of text.split(/\r?\n/)) {
    const hash = rawLine.indexOf("#");
    const line = (hash >= 0 ? rawLine.slice(0, hash) : rawLine).trim();
    if (!line) continue;
    const space = line.search(/\s/);
    const key = space < 0 ? line : line.slice(0, space);
    const rest = space < 0 ? "" : line.slice(space + 1).trim();
    if (key === "newmtl" && rest) {
      current = { name: rest, type: "MTL" };
      materials.push(current);
    } else if (!current) {
      continue;
    } else if (key === "Kd") {
      const parts = rest.split(/\s+/).map(Number);
      if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
        current.color = rgbFloatToHex(parts[0], parts[1], parts[2]);
      }
    } else if (key === "d") {
      const val = Number(rest);
      if (Number.isFinite(val)) current.opacity = val;
    } else if (key === "Tr") {
      const val = Number(rest);
      if (Number.isFinite(val)) current.opacity = Math.max(0, Math.min(1, 1 - val));
    } else if ((key === "map_Kd" || key === "map_Ks" || key === "map_Bump" || key === "bump") && rest) {
      const tex = rest.split(/\s+/).pop();
      if (tex) {
        current.textures ??= [];
        if (!current.textures.includes(tex)) current.textures.push(tex);
      }
    }
  }
  return materials;
}

function inspectPlyHeader(bytes: Uint8Array): { plyFormat: string; plyElements: string[] } {
  const text = new TextDecoder("latin1").decode(bytes);
  const match = /(?:^|\r?\n)end_header[ \t]*(?:\r?\n|$)/.exec(text);
  const headerText = match ? text.slice(0, match.index) : text;
  let plyFormat = "unknown";
  const elements: { name: string; count: number; props: string[] }[] = [];
  let current: { name: string; count: number; props: string[] } | undefined;
  for (const raw of headerText.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("comment") || line.startsWith("obj_info")) continue;
    const parts = line.split(/\s+/);
    if (parts[0] === "format" && parts[1]) {
      plyFormat = parts[1];
    } else if (parts[0] === "element" && parts[1]) {
      current = { name: parts[1], count: Number(parts[2] ?? 0), props: [] };
      elements.push(current);
    } else if (parts[0] === "property" && current) {
      const propName = parts[1] === "list" ? parts[4] : parts[2];
      if (propName) current.props.push(propName);
    }
  }
  return {
    plyFormat,
    plyElements: elements.map((el) => `${el.name} (${el.count}): ${el.props.join(", ")}`),
  };
}

async function analyzeStl(context: ExtractContext): Promise<Mesh3dAnalysis> {
  const bytes = await readBlob(context.file, context.signal);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const parsed = parseStl(buffer);
  const view = new DataView(buffer);
  const isBinary = buffer.byteLength >= 84 && 84 + view.getUint32(80, true) * 50 === buffer.byteLength;
  const extra: Record<string, JsonValue> = { stlEncoding: isBinary ? "binary" : "ascii" };
  let solidName: string | undefined;
  if (isBinary) {
    const header = new TextDecoder("latin1").decode(bytes.subarray(0, 80)).replace(/\0+/g, "").trim();
    if (header) extra.stlHeader = header;
  } else {
    const headText = new TextDecoder("utf-8").decode(bytes.subarray(0, Math.min(256, bytes.byteLength)));
    const match = /^\s*solid[ \t]+([^\r\n]+)/.exec(headText);
    if (match?.[1]?.trim()) {
      solidName = match[1].trim();
      extra.solidName = solidName;
    }
  }
  const totalVertices = parsed.positions.length / 3;
  return {
    format: "stl",
    sizeBytes: context.source.size,
    meshCount: 1,
    totalVertices,
    totalTriangles: parsed.triangles,
    nodeCount: 0,
    materialCount: 0,
    animationCount: 0,
    layerCount: 0,
    bounds: boundsFromPositions([parsed.positions], parsed.origin),
    meshes: [{ name: solidName || "STL Mesh", kind: "mesh", vertices: totalVertices, triangles: parsed.triangles }],
    nodes: [],
    materials: [],
    animations: [],
    layers: [],
    extra,
  };
}

async function analyzeObj(context: ExtractContext): Promise<Mesh3dAnalysis> {
  const { result } = await parseObjStreaming(context.file);
  if (context.signal.aborted) throw abortError();
  if (result.primitives.length === 0) throw new Error("Empty OBJ");

  const meshes: MeshRecord[] = [];
  const usedMaterials = new Set<string>();
  let totalVertices = 0;
  let totalTriangles = 0;
  let totalLines = 0;
  let totalPoints = 0;

  for (let i = 0; i < result.primitives.length; i++) {
    const prim = result.primitives[i];
    const vertices = prim.positions.length / 3;
    const triangles = prim.kind === "mesh" ? Math.floor(vertices / 3) : 0;
    totalVertices += vertices;
    totalTriangles += triangles;
    if (prim.kind === "line") totalLines += Math.floor(vertices / 2);
    if (prim.kind === "points") totalPoints += vertices;
    if (prim.materialName) usedMaterials.add(prim.materialName);
    if (meshes.length < MAX_EXTRACT_RECORDS) {
      meshes.push({
        name: prim.name || `Group_${i + 1}`,
        kind: prim.kind,
        vertices,
        triangles,
        ...(prim.materialName ? { material: prim.materialName } : {}),
      });
    }
  }

  const materials: MaterialRecord[] = [];
  const materialNames = new Set<string>();
  const warnings: string[] = [];

  for (const mtllib of result.mtllibs) {
    if (!context.workspace) {
      warnings.push(`Material library "${mtllib}" not loaded (no workspace access).`);
      continue;
    }
    try {
      const file = await context.workspace.open(resourcePath(mtllib), { signal: context.signal });
      if (!file) {
        warnings.push(`Material library "${mtllib}" not found in workspace.`);
        continue;
      }
      for (const mat of parseMtlText(await file.text())) {
        if (!materialNames.has(mat.name)) {
          materialNames.add(mat.name);
          materials.push(mat);
        }
      }
    } catch (error) {
      if (context.signal.aborted) throw abortError();
      warnings.push(`Failed to read material library "${mtllib}": ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  for (const name of usedMaterials) {
    if (!materialNames.has(name)) {
      materialNames.add(name);
      materials.push({ name, type: "OBJ Material" });
    }
  }

  const extra: Record<string, JsonValue> = {};
  if (result.mtllibs.length > 0) extra.mtllibs = result.mtllibs;
  if (warnings.length > 0) extra.warnings = warnings;

  return {
    format: "obj",
    sizeBytes: context.source.size,
    meshCount: result.primitives.length,
    totalVertices,
    totalTriangles,
    ...(totalLines > 0 ? { totalLines } : {}),
    ...(totalPoints > 0 ? { totalPoints } : {}),
    nodeCount: 0,
    materialCount: materials.length,
    animationCount: 0,
    layerCount: 0,
    bounds: boundsFromPositions(result.primitives.map((p) => p.positions)),
    meshes,
    nodes: [],
    materials,
    animations: [],
    layers: [],
    extra,
  };
}

async function analyzePly(context: ExtractContext): Promise<Mesh3dAnalysis> {
  const headerSlice = await readSlice(context.file, 0, Math.min(64 * 1024, context.source.size));
  const headerInfo = inspectPlyHeader(headerSlice);
  const { result } = await parsePlyStreaming(context.file);
  if (context.signal.aborted) throw abortError();

  const totalVertices = result.positions.length / 3;
  const hasFaces = Boolean(result.indices && result.indices.length > 0);
  const totalTriangles = hasFaces ? Math.floor(result.indices!.length / 3) : 0;

  return {
    format: "ply",
    sizeBytes: context.source.size,
    meshCount: 1,
    totalVertices,
    totalTriangles,
    ...(!hasFaces ? { totalPoints: totalVertices } : {}),
    nodeCount: 0,
    materialCount: 0,
    animationCount: 0,
    layerCount: 0,
    bounds: boundsFromPositions([result.positions]),
    meshes: [
      {
        name: hasFaces ? "PLY Mesh" : "PLY Points",
        kind: hasFaces ? "mesh" : "points",
        vertices: totalVertices,
        triangles: totalTriangles,
      },
    ],
    nodes: [],
    materials: [],
    animations: [],
    layers: [],
    extra: {
      plyFormat: headerInfo.plyFormat,
      plyElements: headerInfo.plyElements,
      hasNormals: Boolean(result.normals),
      hasColors: Boolean(result.colors),
      hasUvs: Boolean(result.uvs),
    },
  };
}

async function analyzeOff(context: ExtractContext): Promise<Mesh3dAnalysis> {
  const { result } = await parseOffStreaming(context.file);
  if (context.signal.aborted) throw abortError();
  const totalVertices = result.positions.length / 3;
  const totalTriangles = Math.floor(result.indices.length / 3);
  return {
    format: "off",
    sizeBytes: context.source.size,
    meshCount: 1,
    totalVertices,
    totalTriangles,
    nodeCount: 0,
    materialCount: 0,
    animationCount: 0,
    layerCount: 0,
    bounds: boundsFromPositions([result.positions]),
    meshes: [{ name: "OFF Mesh", kind: "mesh", vertices: totalVertices, triangles: totalTriangles }],
    nodes: [],
    materials: [],
    animations: [],
    layers: [],
    extra: {},
  };
}

async function analyzeSkp(context: ExtractContext): Promise<Mesh3dAnalysis> {
  const bytes = await readBlob(context.file, context.signal);
  validateSkpInput(bytes);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const scene = buildInstancedScene(buffer, {
    respectEdgeVisibility: true,
    includeCurveSets: false,
    onProgress({ stage, current, total }) {
      const limit = stage === "build_scene" || stage === "legacy_defs" ? 16_384 : 2_000_000;
      checkSkpLimit("records", Math.max(current, total), limit);
    },
  });
  validateSkpScene(scene);

  const materials: MaterialRecord[] = scene.gltfMaterials.map((raw, i) => {
    const m = (raw ?? {}) as {
      name?: string;
      pbrMetallicRoughness?: {
        baseColorFactor?: number[];
        roughnessFactor?: number;
        metallicFactor?: number;
        baseColorTexture?: { index?: number };
      };
    };
    const pbr = m.pbrMetallicRoughness;
    const baseColor = pbr?.baseColorFactor;
    return {
      name: m.name || `Material_${i + 1}`,
      type: "PBR",
      ...(baseColor && baseColor.length >= 3 ? { color: rgbFloatToHex(baseColor[0], baseColor[1], baseColor[2]) } : {}),
      ...(baseColor && baseColor.length >= 4 ? { opacity: baseColor[3] } : {}),
      ...(pbr?.roughnessFactor !== undefined ? { roughness: pbr.roughnessFactor } : {}),
      ...(pbr?.metallicFactor !== undefined ? { metalness: pbr.metallicFactor } : {}),
      ...(pbr?.baseColorTexture?.index !== undefined ? { textures: [`texture_${pbr.baseColorTexture.index}`] } : {}),
    };
  });

  const resourceStats = new Map<string, { vertices: number; triangles: number; material?: string }>();
  const meshes: MeshRecord[] = [];
  for (const res of scene.meshResources) {
    let vertices = 0;
    let triangles = 0;
    let material: string | undefined;
    for (const prim of res.primitives) {
      vertices += prim.positions.length / 3;
      triangles += Math.floor(prim.indices.length / 3);
      if (!material && prim.materialIndex !== undefined) material = materials[prim.materialIndex]?.name;
    }
    resourceStats.set(res.id, { vertices, triangles, material });
    if (meshes.length < MAX_EXTRACT_RECORDS) {
      meshes.push({ name: res.definitionName || res.id, kind: "mesh", vertices, triangles, material });
    }
  }

  const nodes: NodeRecord[] = [];
  const layerCounts = new Map<string, number>();
  let totalVertices = 0;
  let totalTriangles = 0;

  const walkSkp = (node: typeof scene.sceneHierarchy, depth: number) => {
    const stats = node.meshResourceId ? resourceStats.get(node.meshResourceId) : undefined;
    const vertices = stats?.vertices ?? 0;
    const triangles = stats?.triangles ?? 0;
    totalVertices += vertices;
    totalTriangles += triangles;
    if (node.layer) layerCounts.set(node.layer, (layerCounts.get(node.layer) ?? 0) + 1);
    if (depth > 0 && nodes.length < MAX_EXTRACT_RECORDS) {
      nodes.push({
        depth: depth - 1,
        name: node.name || node.definitionName || "(Instance)",
        type: node.meshResourceId ? "Instance" : "Group",
        vertices,
        triangles,
        material: stats?.material,
        layer: node.layer || undefined,
      });
    }
    for (const child of node.children) walkSkp(child, depth + 1);
  };
  walkSkp(scene.sceneHierarchy, 0);

  const layerNames = new Set<string>([
    ...Object.keys(scene.layerHidden),
    ...Object.keys(scene.layerColors ?? {}),
    ...layerCounts.keys(),
  ]);
  const layers: LayerRecord[] = [...layerNames].sort().map((name) => {
    const rgb = scene.layerColors?.[name];
    return {
      name,
      visible: !scene.layerHidden[name],
      ...(rgb ? { color: rgbByteToHex(rgb[0], rgb[1], rgb[2]) } : {}),
      nodeCount: layerCounts.get(name) ?? 0,
    };
  });

  const extra: Record<string, JsonValue> = {
    units: "m",
    textureCount: scene.textures.length,
    meshResourceCount: scene.meshResources.length,
    ...(scene.pages && scene.pages.length > 0 ? { savedScenes: scene.pages.length } : {}),
  };

  return {
    format: "skp",
    sizeBytes: context.source.size,
    meshCount: scene.meshResources.length,
    totalVertices,
    totalTriangles,
    nodeCount: nodes.length,
    materialCount: materials.length,
    animationCount: 0,
    layerCount: layers.length,
    bounds: scene.bounds ? makeBounds(scene.bounds.min, scene.bounds.max) : null,
    meshes,
    nodes,
    materials,
    animations: [],
    layers,
    extra,
  };
}

export async function analyzeMesh3d(context: ExtractContext): Promise<Mesh3dAnalysis> {
  if (context.signal.aborted) throw abortError();
  const ext = context.source.name.split(".").pop()?.toLowerCase() ?? "";
  if (!SUPPORTED_FORMATS.has(ext)) {
    throw new ViewerError("invalid-file", `Unsupported 3D mesh format: "${ext || context.source.name}".`);
  }
  const format = ext as Mesh3dFormat;
  const limit = inputLimitBytes(format);
  if (context.source.size > limit) {
    throw new ViewerError("resource-limit", `File exceeds the ${Math.round(limit / (1024 * 1024))} MiB input limit.`);
  }

  switch (format) {
    case "stl": return analyzeStl(context);
    case "obj": return analyzeObj(context);
    case "ply": return analyzePly(context);
    case "off": return analyzeOff(context);
    case "gltf":
    case "glb": return analyzeGltf(context, format);
    case "fbx":
    case "dae": return analyzeFbxOrDae(context, format);
    case "skp": return analyzeSkp(context);
  }
}

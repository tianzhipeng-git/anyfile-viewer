import { Box3, Mesh, MeshStandardMaterial, Object3D, Vector3 } from "three";
import { disposeObject } from "@anyfile/rendering-3d";
import {
  AgentError,
  abortError,
  DEFAULT_READ_MAX_BYTES,
  isViewerAbortError,
  paginateLines,
  readBlob,
  ViewerError,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import { isGzipMagic, isUsdaHeader, isUsdCrateMagic, isUsdzLocalHeader } from "./probe";
import { parseSplatBytes, parseSpzBlob } from "./splat-parser";
import { SCENE_3D_LIMITS, type ParsedSplatCloud, type ParsedUsdScene } from "./types";
import { composeUsdScene } from "./usd-composer";
import { parseUsdBytes } from "./usd-parser";

const PLUGIN_ID = "scene-3d";

interface UsdNodeRecord {
  depth: number;
  name: string;
  type: string;
  vertices: number;
  triangles: number;
  materialName?: string;
}

interface UsdMaterialRecord {
  name: string;
  type: string;
  color?: string;
  roughness?: number;
  metalness?: number;
  opacity?: number;
}

interface UsdSceneAnalysis {
  kind: "usd";
  parsed: ParsedUsdScene;
  nodes: UsdNodeRecord[];
  materials: UsdMaterialRecord[];
  meshCount: number;
  totalVertices: number;
  totalTriangles: number;
  boundsMin: [number, number, number] | null;
  boundsMax: [number, number, number] | null;
}

interface SplatSceneAnalysis {
  kind: "splat";
  cloud: ParsedSplatCloud;
  meanOpacity: number;
}

type SceneAnalysis = UsdSceneAnalysis | SplatSceneAnalysis;

function mapError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  if (error instanceof ViewerError) {
    const code =
      error.code === "resource-limit"
        ? "resource-limit"
        : error.code === "unsupported-environment"
          ? "runtime-unavailable"
          : "invalid-file";
    throw new AgentError(code, error.message, { pluginId: PLUGIN_ID, cause: error });
  }
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "Failed to extract 3D scene.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

function fmtNum(n: number): string {
  return Number.isFinite(n) ? Number(n.toPrecision(5)).toString() : "0";
}

function fmtVec3(v: [number, number, number]): string {
  return `(${fmtNum(v[0])}, ${fmtNum(v[1])}, ${fmtNum(v[2])})`;
}

async function analyzeScene(context: ExtractContext): Promise<SceneAnalysis> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > SCENE_3D_LIMITS.maxInputBytes) {
    throw new ViewerError("resource-limit", "File exceeds the 256 MiB input limit.");
  }

  const head = await readBlob(context.file.slice(0, Math.min(context.source.size, 4096)), context.signal);
  if (context.signal.aborted) throw abortError();

  if (isGzipMagic(head)) {
    const cloud = await parseSpzBlob(context.file, context.signal);
    return summarizeSplat(cloud);
  }

  if (isUsdCrateMagic(head) || isUsdaHeader(head) || isUsdzLocalHeader(head)) {
    const bytes = await readBlob(context.file, context.signal);
    const parsed = parseUsdBytes(bytes, context.source.name, { includeTextures: true });
    const group = await composeUsdScene(parsed, { decodeTextures: false, signal: context.signal });
    try {
      return summarizeUsd(parsed, group);
    } finally {
      disposeObject(group);
    }
  }

  if (context.source.name.toLowerCase().endsWith(".splat")) {
    const bytes = await readBlob(context.file, context.signal);
    const cloud = parseSplatBytes(bytes);
    return summarizeSplat(cloud);
  }

  throw new ViewerError("invalid-file", "Unrecognized 3D scene or Gaussian splat format.");
}

function summarizeSplat(cloud: ParsedSplatCloud): SplatSceneAnalysis {
  let alphaSum = 0;
  for (let i = 0; i < cloud.count; i += 1) {
    alphaSum += cloud.colors[i * 4 + 3];
  }
  const meanOpacity = cloud.count > 0 ? alphaSum / cloud.count : 0;
  return { kind: "splat", cloud, meanOpacity };
}

function summarizeUsd(parsed: ParsedUsdScene, root: Object3D): UsdSceneAnalysis {
  const nodes: UsdNodeRecord[] = [];
  const materialMap = new Map<string, UsdMaterialRecord>();
  let meshCount = 0;
  let totalVertices = 0;
  let totalTriangles = 0;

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

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        const name = mat.name || `${mat.type}_${materialMap.size + 1}`;
        if (!materialName) materialName = name;
        if (!materialMap.has(name)) {
          const rec: UsdMaterialRecord = { name, type: mat.type, opacity: mat.opacity };
          if (mat instanceof MeshStandardMaterial) {
            rec.color = `#${mat.color.getHexString()}`;
            rec.roughness = mat.roughness;
            rec.metalness = mat.metalness;
          }
          materialMap.set(name, rec);
        }
      }
    }

    if (depth > 0 && nodes.length < 4096) {
      nodes.push({
        depth: depth - 1,
        name: obj.name || `(${obj.type})`,
        type: obj.type,
        vertices,
        triangles,
        materialName,
      });
    }

    for (const child of obj.children) {
      walk(child, depth + 1);
    }
  };

  root.updateMatrixWorld(true);
  walk(root, 0);

  let boundsMin: [number, number, number] | null = null;
  let boundsMax: [number, number, number] | null = null;
  if (totalVertices > 0) {
    const box = new Box3().setFromObject(root);
    if (!box.isEmpty()) {
      const min = box.min;
      const max = box.max;
      if ([min.x, min.y, min.z, max.x, max.y, max.z].every(Number.isFinite)) {
        boundsMin = [min.x, min.y, min.z];
        boundsMax = [max.x, max.y, max.z];
      }
    }
  }

  return {
    kind: "usd",
    parsed,
    nodes,
    materials: [...materialMap.values()],
    meshCount,
    totalVertices,
    totalTriangles,
    boundsMin,
    boundsMax,
  };
}

function buildUsdLines(analysis: UsdSceneAnalysis, target: string): string[] {
  if (target === "hierarchy") {
    const lines = ["# Scene Hierarchy", ""];
    if (analysis.nodes.length === 0) {
      lines.push("_No scene nodes found._");
      return lines;
    }
    for (const node of analysis.nodes) {
      const indent = "  ".repeat(Math.min(node.depth, 16));
      const detail = node.vertices > 0
        ? ` — ${node.vertices.toLocaleString("en")} vertices, ${node.triangles.toLocaleString("en")} triangles${node.materialName ? `, material: ${node.materialName}` : ""}`
        : "";
      lines.push(`${indent}- **${node.name}** (${node.type})${detail}`);
    }
    return lines;
  }

  if (target === "materials") {
    const lines = ["# Materials", ""];
    if (analysis.materials.length === 0) {
      lines.push("_No materials found._");
      return lines;
    }
    lines.push("| Name | Type | Color | Roughness | Metalness | Opacity |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const mat of analysis.materials) {
      lines.push(
        `| ${mat.name} | ${mat.type} | ${mat.color ?? "—"} | ${mat.roughness !== undefined ? fmtNum(mat.roughness) : "—"} | ${mat.metalness !== undefined ? fmtNum(mat.metalness) : "—"} | ${mat.opacity !== undefined ? fmtNum(mat.opacity) : "—"} |`,
      );
    }
    return lines;
  }

  // Default: summary
  const { parsed } = analysis;
  const lines = [
    `# OpenUSD Scene (${parsed.kind.toUpperCase()})`,
    "",
    `- **Root layer**: ${parsed.rootLayerPath}`,
    `- **Up axis**: ${parsed.upAxis.toUpperCase()}`,
    ...(parsed.metersPerUnit ? [`- **Meters per unit**: ${parsed.metersPerUnit}`] : []),
    `- **Meshes**: ${analysis.meshCount}`,
    `- **Vertices**: ${analysis.totalVertices.toLocaleString("en")}`,
    `- **Triangles**: ${analysis.totalTriangles.toLocaleString("en")}`,
    `- **Materials**: ${analysis.materials.length}`,
    `- **Textures**: ${parsed.textures.length}`,
    ...(parsed.kind === "usdz" ? [`- **Package entries**: ${parsed.entryCount}`] : []),
  ];

  if (analysis.boundsMin && analysis.boundsMax) {
    const size: [number, number, number] = [
      analysis.boundsMax[0] - analysis.boundsMin[0],
      analysis.boundsMax[1] - analysis.boundsMin[1],
      analysis.boundsMax[2] - analysis.boundsMin[2],
    ];
    lines.push(`- **Bounding box min**: ${fmtVec3(analysis.boundsMin)}`);
    lines.push(`- **Bounding box max**: ${fmtVec3(analysis.boundsMax)}`);
    lines.push(`- **Dimensions**: ${fmtVec3(size)}`);
  }

  if (parsed.textures.length > 0) {
    lines.push("", "## Embedded Textures", "");
    lines.push("| Path | Format | Dimensions |");
    lines.push("| --- | --- | --- |");
    for (const tex of parsed.textures) {
      lines.push(`| ${tex.path} | ${tex.mimeType} | ${tex.width} × ${tex.height} |`);
    }
  }

  return lines;
}

function buildSplatLines(analysis: SplatSceneAnalysis, target: string): string[] {
  const { cloud } = analysis;
  if (target === "samples") {
    const lines = ["# Sample Gaussian Splats", ""];
    lines.push("| # | Position (x, y, z) | Color (R, G, B) | Opacity |");
    lines.push("| --- | --- | --- | --- |");
    const limit = Math.min(cloud.count, 100);
    const [ox, oy, oz] = cloud.origin;
    for (let i = 0; i < limit; i += 1) {
      const p3 = i * 3;
      const c4 = i * 4;
      const pos: [number, number, number] = [
        cloud.positions[p3] + ox,
        cloud.positions[p3 + 1] + oy,
        cloud.positions[p3 + 2] + oz,
      ];
      const r = Math.round(cloud.colors[c4] * 255);
      const g = Math.round(cloud.colors[c4 + 1] * 255);
      const b = Math.round(cloud.colors[c4 + 2] * 255);
      const a = fmtNum(cloud.colors[c4 + 3]);
      lines.push(`| ${i} | ${fmtVec3(pos)} | (${r}, ${g}, ${b}) | ${a} |`);
    }
    return lines;
  }

  const size: [number, number, number] = [
    cloud.worldMax[0] - cloud.worldMin[0],
    cloud.worldMax[1] - cloud.worldMin[1],
    cloud.worldMax[2] - cloud.worldMin[2],
  ];
  return [
    `# 3D Gaussian Splatting (${cloud.kind.toUpperCase()})`,
    "",
    ...(cloud.version !== undefined ? [`- **SPZ version**: ${cloud.version}`] : []),
    `- **Total splats**: ${cloud.totalCount.toLocaleString("en")}`,
    `- **Decoded splats**: ${cloud.count.toLocaleString("en")}`,
    `- **SH degree**: ${cloud.shDegree}`,
    ...(cloud.antialiased !== undefined ? [`- **Antialiased**: ${cloud.antialiased ? "yes" : "no"}`] : []),
    `- **Mean opacity**: ${fmtNum(analysis.meanOpacity)}`,
    `- **Bounding box min**: ${fmtVec3(cloud.worldMin)}`,
    `- **Bounding box max**: ${fmtVec3(cloud.worldMax)}`,
    `- **Dimensions**: ${fmtVec3(size)}`,
  ];
}

const scene3dExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    let analysis: SceneAnalysis;
    try {
      analysis = await analyzeScene(context);
    } catch (error) {
      mapError(error);
    }

    if (analysis.kind === "usd") {
      const size = analysis.boundsMin && analysis.boundsMax
        ? new Vector3(
            analysis.boundsMax[0] - analysis.boundsMin[0],
            analysis.boundsMax[1] - analysis.boundsMin[1],
            analysis.boundsMax[2] - analysis.boundsMin[2],
          ).toArray()
        : null;
      const targets: TargetEntry[] = [
        { id: "summary", title: "Scene summary", kind: "section" },
        { id: "hierarchy", title: "Scene hierarchy", kind: "section", size: analysis.nodes.length },
        { id: "materials", title: "Materials", kind: "section", size: analysis.materials.length },
      ];
      return {
        metadata: {
          format: analysis.parsed.kind,
          rootLayer: analysis.parsed.rootLayerPath,
          upAxis: analysis.parsed.upAxis,
          ...(analysis.parsed.metersPerUnit !== undefined ? { metersPerUnit: analysis.parsed.metersPerUnit } : {}),
          meshes: analysis.meshCount,
          vertices: analysis.totalVertices,
          triangles: analysis.totalTriangles,
          materials: analysis.materials.length,
          textures: analysis.parsed.textures.length,
          ...(size ? { dimensions: size } : {}),
        },
        targets,
      };
    }

    const { cloud } = analysis;
    const targets: TargetEntry[] = [
      { id: "summary", title: "Gaussian splat summary", kind: "section" },
      { id: "samples", title: "Sample splats", kind: "table", size: Math.min(cloud.count, 100) },
    ];
    return {
      metadata: {
        format: cloud.kind,
        ...(cloud.version !== undefined ? { version: cloud.version } : {}),
        totalSplats: cloud.totalCount,
        decodedSplats: cloud.count,
        shDegree: cloud.shDegree,
        ...(cloud.antialiased !== undefined ? { antialiased: cloud.antialiased } : {}),
        meanOpacity: Number(analysis.meanOpacity.toFixed(4)),
        dimensions: [
          cloud.worldMax[0] - cloud.worldMin[0],
          cloud.worldMax[1] - cloud.worldMin[1],
          cloud.worldMax[2] - cloud.worldMin[2],
        ],
      },
      targets,
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    let analysis: SceneAnalysis;
    try {
      analysis = await analyzeScene(context);
    } catch (error) {
      mapError(error);
    }

    const validTargets = analysis.kind === "usd"
      ? ["summary", "hierarchy", "materials"]
      : ["summary", "samples"];
    const target = params.target ?? "summary";
    if (!validTargets.includes(target)) {
      throw new AgentError("target-not-found", `Unknown target "${target}". Valid targets: ${validTargets.join(", ")}.`, {
        pluginId: PLUGIN_ID,
      });
    }

    let lines = analysis.kind === "usd"
      ? buildUsdLines(analysis, target)
      : buildSplatLines(analysis, target);

    if (params.filter) {
      const needle = params.filter.toLowerCase();
      lines = lines.filter((line) => line.toLowerCase().includes(needle));
    }

    const maxBytes = params.maxBytes ?? DEFAULT_READ_MAX_BYTES;
    const page = paginateLines(lines, params.cursor, maxBytes, PLUGIN_ID);

    return {
      contentType: "markdown",
      content: page.content,
      truncated: page.truncated,
      ...(page.nextCursor !== undefined ? { nextCursor: page.nextCursor } : {}),
      ...(params.filter ? { filterApplied: true } : {}),
    };
  },
};

export default scene3dExtractor;

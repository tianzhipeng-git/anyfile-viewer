import { importRuntime } from "@anyfile/runtime-assets";
import {
  AgentError,
  DEFAULT_READ_MAX_BYTES,
  abortError,
  escapeMarkdownCell,
  isViewerAbortError,
  paginateLines,
  type BinarySource,
  type ExtractContext,
  type InspectPayload,
  type JsonValue,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import { detectCadFormat, parseCadExchangeHeader, type CadFormat, type CadHeaderInfo } from "./header";
import { OCCT_ARTIFACT_VERSION } from "./runtime";
import { INPUT_LIMIT, type CadNode, type KernelMesh, type KernelResult } from "./types";

const PLUGIN_ID = "cad-exchange";
const OCCT_VENDOR_DIR = `occt-import-js/${OCCT_ARTIFACT_VERSION}/`;

interface OcctKernel {
  ReadFile(format: string, bytes: Uint8Array, params: Record<string, unknown>): KernelResult;
}

interface Bounds3D {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
}

interface MeshSummary {
  index: number;
  name: string;
  vertices: number;
  triangles: number;
  brepFaces: number;
  color?: string;
  bounds: Bounds3D | null;
}

interface TreeEntry {
  depth: number;
  name: string;
  meshIndices: number[];
}

interface CadAnalysis {
  format: CadFormat;
  sizeBytes: number;
  header: CadHeaderInfo | null;
  meshes: MeshSummary[];
  tree: TreeEntry[];
  nodeCount: number;
  brepFaceCount: number;
  totalVertices: number;
  totalTriangles: number;
  bounds: Bounds3D | null;
}

let kernelPromise: Promise<OcctKernel> | undefined;
const analysisCache = new WeakMap<BinarySource, Promise<CadAnalysis>>();

function loadKernel(context: ExtractContext): Promise<OcctKernel> {
  kernelPromise ??= (async () => {
    const jsUrl = await context.vendor.url(`${OCCT_VENDOR_DIR}occt-import-js.js`);
    const wasmBinary = await context.vendor.bytes(`${OCCT_VENDOR_DIR}occt-import-js.wasm`);
    const hadSelf = typeof globalThis.self !== "undefined";
    const previousSelf = (globalThis as Record<string, unknown>).self;
    if (!hadSelf) {
      (globalThis as Record<string, unknown>).self = { location: { href: jsUrl } };
    }
    try {
      const runtimeModule = await importRuntime<{
        default(opts: { wasmBinary: Uint8Array; print(): void; printErr(): void }): Promise<OcctKernel>;
      }>(jsUrl);
      return await runtimeModule.default({ wasmBinary, print() {}, printErr() {} });
    } finally {
      if (!hadSelf) {
        if (previousSelf === undefined) {
          delete (globalThis as Record<string, unknown>).self;
        } else {
          (globalThis as Record<string, unknown>).self = previousSelf;
        }
      }
    }
  })().catch((error: unknown) => {
    kernelPromise = undefined;
    throw new AgentError(
      "runtime-unavailable",
      `OCCT CAD runtime failed to load: ${error instanceof Error ? error.message : String(error)}`,
      { pluginId: PLUGIN_ID, cause: error },
    );
  });
  return kernelPromise;
}

function rgbToHex(color: [number, number, number] | undefined): string | undefined {
  if (!color || color.length < 3) return undefined;
  const clampByte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  const hex = (v: number) => clampByte(v).toString(16).padStart(2, "0");
  return `#${hex(color[0])}${hex(color[1])}${hex(color[2])}`;
}

function roundNum(n: number): number {
  return Number.isFinite(n) ? Number(n.toFixed(4)) : 0;
}

function fmtNum(n: number): string {
  return Number.isFinite(n) ? Number(n.toPrecision(5)).toString() : "0";
}

function fmtVec3(v: [number, number, number]): string {
  return `(${fmtNum(v[0])}, ${fmtNum(v[1])}, ${fmtNum(v[2])})`;
}

function makeBounds(min: [number, number, number], max: [number, number, number]): Bounds3D | null {
  if (![...min, ...max].every(Number.isFinite)) return null;
  const rMin: [number, number, number] = [roundNum(min[0]), roundNum(min[1]), roundNum(min[2])];
  const rMax: [number, number, number] = [roundNum(max[0]), roundNum(max[1]), roundNum(max[2])];
  const rSize: [number, number, number] = [
    roundNum(max[0] - min[0]),
    roundNum(max[1] - min[1]),
    roundNum(max[2] - min[2]),
  ];
  return { min: rMin, max: rMax, size: rSize };
}

function summarizeMesh(mesh: KernelMesh, index: number, globalMin: [number, number, number], globalMax: [number, number, number]): MeshSummary {
  const positions = mesh.attributes?.position?.array ?? [];
  const indices = mesh.index?.array ?? [];
  const vertices = Math.floor(positions.length / 3);
  const triangles = Math.floor(indices.length / 3);
  const brepFaces = mesh.brep_faces?.length ?? 0;

  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
    if (x < globalMin[0]) globalMin[0] = x;
    if (y < globalMin[1]) globalMin[1] = y;
    if (z < globalMin[2]) globalMin[2] = z;
    if (x > globalMax[0]) globalMax[0] = x;
    if (y > globalMax[1]) globalMax[1] = y;
    if (z > globalMax[2]) globalMax[2] = z;
  }

  return {
    index,
    name: mesh.name?.trim() || `Mesh ${index + 1}`,
    vertices,
    triangles,
    brepFaces,
    color: rgbToHex(mesh.color),
    bounds: vertices > 0 ? makeBounds(min, max) : null,
  };
}

function walkTree(root: CadNode | undefined): { tree: TreeEntry[]; nodeCount: number } {
  const tree: TreeEntry[] = [];
  let nodeCount = 0;
  if (!root) return { tree, nodeCount };

  const visit = (node: CadNode, depth: number) => {
    nodeCount += 1;
    if (tree.length < 4096) {
      tree.push({
        depth,
        name: node.name?.trim() || (depth === 0 ? "(Root)" : "(Unnamed Node)"),
        meshIndices: Array.isArray(node.meshes) ? [...node.meshes] : [],
      });
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) visit(child, depth + 1);
    }
  };

  visit(root, 0);
  return { tree, nodeCount };
}

async function runAnalyzeCad(context: ExtractContext): Promise<CadAnalysis> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > INPUT_LIMIT) {
    throw new AgentError("resource-limit", "CAD input exceeds the 128 MiB size limit.", { pluginId: PLUGIN_ID });
  }

  const bytes = await context.source.read(0, context.source.size, context.signal);
  if (context.signal.aborted) throw abortError();

  const format = detectCadFormat(bytes, context.source.name);
  if (!format) {
    throw new AgentError("invalid-file", "Unrecognized CAD exchange format (expected STEP, IGES, or BREP).", {
      pluginId: PLUGIN_ID,
    });
  }

  const header = parseCadExchangeHeader(format, bytes);
  const kernel = await loadKernel(context);
  if (context.signal.aborted) throw abortError();

  let result: KernelResult;
  try {
    result = kernel.ReadFile(format, bytes, {
      linearUnit: "millimeter",
      linearDeflectionType: "bounding_box_ratio",
      linearDeflection: 0.002,
      angularDeflection: 0.5,
    });
  } catch (error) {
    if (error instanceof AgentError || isViewerAbortError(error)) throw error;
    throw new AgentError(
      error instanceof RangeError ? "resource-limit" : "invalid-file",
      error instanceof Error ? error.message : "Failed to tessellate CAD file.",
      { pluginId: PLUGIN_ID, cause: error },
    );
  }

  if (!result?.success || !Array.isArray(result.meshes) || result.meshes.length === 0) {
    throw new AgentError(
      result?.error === "resource-limit" ? "resource-limit" : "invalid-file",
      result?.error || "CAD file could not be tessellated into geometry.",
      { pluginId: PLUGIN_ID },
    );
  }

  const globalMin: [number, number, number] = [Infinity, Infinity, Infinity];
  const globalMax: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const meshes = result.meshes.map((mesh, i) => summarizeMesh(mesh, i, globalMin, globalMax));

  let brepFaceCount = 0;
  let totalVertices = 0;
  let totalTriangles = 0;
  for (const m of meshes) {
    brepFaceCount += m.brepFaces;
    totalVertices += m.vertices;
    totalTriangles += m.triangles;
  }

  const { tree, nodeCount } = walkTree(result.root);
  const bounds = totalVertices > 0 ? makeBounds(globalMin, globalMax) : null;

  return {
    format,
    sizeBytes: context.source.size,
    header,
    meshes,
    tree,
    nodeCount,
    brepFaceCount,
    totalVertices,
    totalTriangles,
    bounds,
  };
}

async function analyzeCad(context: ExtractContext): Promise<CadAnalysis> {
  if (context.signal.aborted) throw abortError();
  let pending = analysisCache.get(context.source);
  if (!pending) {
    pending = runAnalyzeCad(context);
    analysisCache.set(context.source, pending);
    pending.catch(() => {
      if (analysisCache.get(context.source) === pending) {
        analysisCache.delete(context.source);
      }
    });
  }
  const analysis = await pending;
  if (context.signal.aborted) throw abortError();
  return analysis;
}

async function readHeaderOnly(context: ExtractContext): Promise<CadHeaderInfo | null> {
  if (context.signal.aborted) throw abortError();
  const cached = analysisCache.get(context.source);
  if (cached) {
    const analysis = await cached;
    if (context.signal.aborted) throw abortError();
    return analysis.header;
  }
  if (context.source.size > INPUT_LIMIT) {
    throw new AgentError("resource-limit", "CAD input exceeds the 128 MiB size limit.", { pluginId: PLUGIN_ID });
  }
  const bytes = await context.source.read(0, context.source.size, context.signal);
  if (context.signal.aborted) throw abortError();
  const format = detectCadFormat(bytes, context.source.name);
  if (!format) {
    throw new AgentError("invalid-file", "Unrecognized CAD exchange format (expected STEP, IGES, or BREP).", {
      pluginId: PLUGIN_ID,
    });
  }
  return parseCadExchangeHeader(format, bytes);
}

function headerToJson(header: CadHeaderInfo): Record<string, JsonValue> {
  if (header.format === "step") {
    return {
      format: header.format,
      schemas: header.schemas,
      description: header.description,
      ...(header.implementationLevel ? { implementationLevel: header.implementationLevel } : {}),
      ...(header.fileName ? { fileName: header.fileName } : {}),
      ...(header.timeStamp ? { timeStamp: header.timeStamp } : {}),
      author: header.author,
      organization: header.organization,
      ...(header.preprocessorVersion ? { preprocessorVersion: header.preprocessorVersion } : {}),
      ...(header.originatingSystem ? { originatingSystem: header.originatingSystem } : {}),
      ...(header.authorization ? { authorization: header.authorization } : {}),
      entityCount: header.entityCount,
    };
  }
  if (header.format === "iges") {
    return {
      format: header.format,
      startComments: header.startComments,
      ...(header.productIdSender ? { productIdSender: header.productIdSender } : {}),
      ...(header.fileName ? { fileName: header.fileName } : {}),
      ...(header.nativeSystemId ? { nativeSystemId: header.nativeSystemId } : {}),
      ...(header.preprocessorVersion ? { preprocessorVersion: header.preprocessorVersion } : {}),
      ...(header.unitsFlag !== undefined ? { unitsFlag: header.unitsFlag } : {}),
      ...(header.units ? { units: header.units } : {}),
      ...(header.timeStamp ? { timeStamp: header.timeStamp } : {}),
      ...(header.author ? { author: header.author } : {}),
      ...(header.organization ? { organization: header.organization } : {}),
    };
  }
  return {
    format: header.format,
    headerType: header.headerType,
    ...(header.version ? { version: header.version } : {}),
    sections: header.sections,
  };
}

function buildMetadata(analysis: CadAnalysis): Record<string, JsonValue> {
  const { header, bounds } = analysis;
  const meta: Record<string, JsonValue> = {
    format: analysis.format,
    sizeBytes: analysis.sizeBytes,
    meshCount: analysis.meshes.length,
    brepFaceCount: analysis.brepFaceCount,
    totalVertices: analysis.totalVertices,
    totalTriangles: analysis.totalTriangles,
    nodeCount: analysis.nodeCount,
    units: "mm",
    ...(bounds ? { bounds: { min: bounds.min, max: bounds.max, size: bounds.size } } : {}),
  };

  if (header?.format === "step") {
    if (header.schemas[0]) meta.schema = header.schemas[0];
    if (header.schemas.length > 0) meta.schemas = header.schemas;
    if (header.originatingSystem) meta.originatingSystem = header.originatingSystem;
    if (header.fileName) meta.fileName = header.fileName;
    if (header.timeStamp) meta.timeStamp = header.timeStamp;
    if (header.preprocessorVersion) meta.preprocessorVersion = header.preprocessorVersion;
    meta.entityCount = header.entityCount;
  } else if (header?.format === "iges") {
    if (header.fileName) meta.fileName = header.fileName;
    if (header.nativeSystemId) meta.originatingSystem = header.nativeSystemId;
    if (header.preprocessorVersion) meta.preprocessorVersion = header.preprocessorVersion;
    if (header.timeStamp) meta.timeStamp = header.timeStamp;
    if (header.author) meta.author = header.author;
    if (header.organization) meta.organization = header.organization;
  } else if (header?.format === "brep") {
    meta.headerType = header.headerType;
    if (header.version) meta.version = header.version;
  }

  return meta;
}

function buildSummaryLines(analysis: CadAnalysis): string[] {
  const lines: string[] = [`# CAD Exchange Model (${analysis.format.toUpperCase()})`, ""];
  const { header } = analysis;
  if (header?.format === "step") {
    if (header.schemas.length > 0) lines.push(`- **Schema**: ${header.schemas.join(", ")}`);
    if (header.fileName) lines.push(`- **File Name**: ${header.fileName}`);
    if (header.originatingSystem) lines.push(`- **Originating System**: ${header.originatingSystem}`);
    if (header.timeStamp) lines.push(`- **Timestamp**: ${header.timeStamp}`);
    lines.push(`- **STEP Entities**: ${header.entityCount.toLocaleString("en")}`);
  } else if (header?.format === "iges") {
    if (header.fileName) lines.push(`- **File Name**: ${header.fileName}`);
    if (header.nativeSystemId) lines.push(`- **Native System**: ${header.nativeSystemId}`);
    if (header.units) lines.push(`- **Source Units**: ${header.units}`);
  } else if (header?.format === "brep") {
    lines.push(`- **Header**: ${header.headerType}${header.version ? ` (${header.version})` : ""}`);
  }

  lines.push(`- **Meshes**: ${analysis.meshes.length}`);
  lines.push(`- **B-Rep Faces**: ${analysis.brepFaceCount.toLocaleString("en")}`);
  lines.push(`- **Vertices**: ${analysis.totalVertices.toLocaleString("en")}`);
  lines.push(`- **Triangles**: ${analysis.totalTriangles.toLocaleString("en")}`);
  lines.push(`- **Assembly Nodes**: ${analysis.nodeCount}`);
  lines.push(`- **Units**: mm`);

  if (analysis.bounds) {
    lines.push(`- **Bounding Box Min (mm)**: ${fmtVec3(analysis.bounds.min)}`);
    lines.push(`- **Bounding Box Max (mm)**: ${fmtVec3(analysis.bounds.max)}`);
    lines.push(`- **Dimensions (mm)**: ${fmtVec3(analysis.bounds.size)}`);
  }
  return lines;
}

function buildTreeLines(analysis: CadAnalysis): string[] {
  const lines: string[] = ["# Assembly Tree", ""];
  if (analysis.tree.length === 0) {
    lines.push("_No assembly nodes found._");
    return lines;
  }
  for (const node of analysis.tree) {
    const indent = "  ".repeat(Math.min(node.depth, 16));
    const meshNames = node.meshIndices
      .map((idx) => analysis.meshes[idx]?.name ?? `Mesh ${idx + 1}`)
      .filter(Boolean);
    const suffix = meshNames.length > 0 ? ` — meshes: ${meshNames.join(", ")}` : "";
    lines.push(`${indent}- **${node.name}**${suffix}`);
  }
  return lines;
}

function buildMeshLines(analysis: CadAnalysis): string[] {
  const lines = [
    "| # | Name | Vertices | Triangles | B-Rep Faces | Color | Size (mm) |",
    "| ---: | --- | ---: | ---: | ---: | --- | --- |",
  ];
  for (const m of analysis.meshes) {
    lines.push(
      `| ${m.index + 1} | ${escapeMarkdownCell(m.name)} | ${m.vertices} | ${m.triangles} | ${m.brepFaces} | ${m.color ?? "—"} | ${m.bounds ? fmtVec3(m.bounds.size) : "—"} |`,
    );
  }
  return lines;
}

const cadExchangeExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const analysis = await analyzeCad(context);
    const targets: TargetEntry[] = [
      { id: "summary", title: "CAD Model Summary", kind: "entry" },
      ...(analysis.header ? [{ id: "header", title: "CAD Header", kind: "entry" } satisfies TargetEntry] : []),
      { id: "tree", title: "Assembly Tree", kind: "entry", size: analysis.nodeCount },
      { id: "meshes", title: "Meshes", kind: "table", size: analysis.meshes.length },
    ];
    return { metadata: buildMetadata(analysis), targets };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const target = params.target?.trim() || "summary";

    let lines: string[];
    let contentType: ReadResult["contentType"] = "markdown";

    if (target === "header") {
      const header = await readHeaderOnly(context);
      if (!header) {
        throw new AgentError("target-not-found", "No CAD header metadata available.", { pluginId: PLUGIN_ID });
      }
      lines = JSON.stringify(headerToJson(header), null, 2).split("\n");
      contentType = "json";
    } else if (target === "summary" || target === "tree" || target === "meshes") {
      const analysis = await analyzeCad(context);
      if (target === "summary") {
        lines = buildSummaryLines(analysis);
      } else if (target === "tree") {
        lines = buildTreeLines(analysis);
      } else {
        lines = buildMeshLines(analysis);
      }
    } else {
      throw new AgentError("target-not-found", `CAD target not found: "${target}".`, { pluginId: PLUGIN_ID });
    }

    let filterApplied: boolean | undefined;
    if (params.filter && params.filter.trim().length > 0) {
      const needle = params.filter.toLowerCase();
      lines = lines.filter((line) => line.toLowerCase().includes(needle));
      filterApplied = true;
    }

    const page = paginateLines(lines, params.cursor, params.maxBytes ?? DEFAULT_READ_MAX_BYTES, PLUGIN_ID);
    const resolvedType =
      contentType === "json" && (page.truncated || Boolean(params.cursor) || Boolean(filterApplied))
        ? "text"
        : contentType;

    return {
      content: page.content,
      contentType: resolvedType,
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      truncated: page.truncated,
      ...(filterApplied !== undefined ? { filterApplied } : {}),
    };
  },
};

export default cadExchangeExtractor;

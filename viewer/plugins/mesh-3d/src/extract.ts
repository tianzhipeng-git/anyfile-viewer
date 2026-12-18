import {
  AgentError,
  DEFAULT_READ_MAX_BYTES,
  escapeMarkdownCell,
  isViewerAbortError,
  paginateLines,
  ViewerError,
  type ExtractContext,
  type InspectPayload,
  type JsonValue,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import { analyzeMesh3d, type Mesh3dAnalysis } from "./extract-formats";

const PLUGIN_ID = "mesh-3d";

function mapError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  if (error instanceof RangeError) {
    throw new AgentError("resource-limit", error.message || "3D model exceeds resource limits.", {
      pluginId: PLUGIN_ID,
      cause: error,
    });
  }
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
    error instanceof Error ? error.message : "Failed to extract 3D model.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

function fmtNum(n: number): string {
  return Number.isFinite(n) ? Number(n.toPrecision(5)).toString() : "0";
}

function fmtVec3(v: [number, number, number]): string {
  return `(${fmtNum(v[0])}, ${fmtNum(v[1])}, ${fmtNum(v[2])})`;
}

function buildTargets(analysis: Mesh3dAnalysis): TargetEntry[] {
  const targets: TargetEntry[] = [
    { id: "summary", title: "Model Summary", kind: "entry" },
  ];
  if (analysis.nodes.length > 0) {
    targets.push({ id: "hierarchy", title: "Scene Hierarchy", kind: "entry", size: analysis.nodes.length });
  }
  if (analysis.meshes.length > 0) {
    targets.push({ id: "meshes", title: "Meshes", kind: "table", size: analysis.meshes.length });
  }
  if (analysis.materials.length > 0) {
    targets.push({ id: "materials", title: "Materials", kind: "table", size: analysis.materials.length });
  }
  if (analysis.animations.length > 0) {
    targets.push({ id: "animations", title: "Animations", kind: "table", size: analysis.animations.length });
  }
  if (analysis.layers.length > 0) {
    targets.push({ id: "layers", title: "Layers", kind: "table", size: analysis.layers.length });
  }
  return targets;
}

function buildSummaryLines(analysis: Mesh3dAnalysis): string[] {
  const lines = [
    `# 3D Model Summary (${analysis.format.toUpperCase()})`,
    "",
    `- **Format**: ${analysis.format.toUpperCase()}`,
    `- **Size**: ${analysis.sizeBytes.toLocaleString("en")} bytes`,
    `- **Meshes**: ${analysis.meshCount.toLocaleString("en")}`,
    `- **Vertices**: ${analysis.totalVertices.toLocaleString("en")}`,
    `- **Triangles**: ${analysis.totalTriangles.toLocaleString("en")}`,
  ];
  if (analysis.totalLines) lines.push(`- **Line segments**: ${analysis.totalLines.toLocaleString("en")}`);
  if (analysis.totalPoints) lines.push(`- **Points**: ${analysis.totalPoints.toLocaleString("en")}`);
  if (analysis.nodeCount > 0) lines.push(`- **Scene nodes**: ${analysis.nodeCount.toLocaleString("en")}`);
  if (analysis.materialCount > 0) lines.push(`- **Materials**: ${analysis.materialCount.toLocaleString("en")}`);
  if (analysis.animationCount > 0) lines.push(`- **Animations**: ${analysis.animationCount.toLocaleString("en")}`);
  if (analysis.layerCount > 0) lines.push(`- **Layers**: ${analysis.layerCount.toLocaleString("en")}`);

  if (analysis.bounds) {
    lines.push(`- **Bounding box min**: ${fmtVec3(analysis.bounds.min)}`);
    lines.push(`- **Bounding box max**: ${fmtVec3(analysis.bounds.max)}`);
    lines.push(`- **Dimensions**: ${fmtVec3(analysis.bounds.size)}`);
  }

  for (const [key, value] of Object.entries(analysis.extra)) {
    if (key === "warnings" && Array.isArray(value)) continue;
    const formatted = Array.isArray(value) ? value.join("; ") : String(value);
    lines.push(`- **${key}**: ${formatted}`);
  }

  const warnings = analysis.extra.warnings;
  if (Array.isArray(warnings) && warnings.length > 0) {
    lines.push("", "## Warnings", "");
    for (const w of warnings) lines.push(`- ${String(w)}`);
  }

  return lines;
}

function buildTargetLines(analysis: Mesh3dAnalysis, target: string): string[] {
  if (target === "summary") return buildSummaryLines(analysis);

  if (target === "hierarchy") {
    const lines = ["# Scene Hierarchy", ""];
    for (const node of analysis.nodes) {
      const indent = "  ".repeat(Math.min(node.depth, 16));
      const parts: string[] = [];
      if (node.vertices > 0) parts.push(`${node.vertices.toLocaleString("en")} vertices`);
      if (node.triangles > 0) parts.push(`${node.triangles.toLocaleString("en")} triangles`);
      if (node.material) parts.push(`material: ${node.material}`);
      if (node.layer) parts.push(`layer: ${node.layer}`);
      const detail = parts.length > 0 ? ` — ${parts.join(", ")}` : "";
      lines.push(`${indent}- **${node.name}** (${node.type})${detail}`);
    }
    return lines;
  }

  if (target === "meshes") {
    const lines = ["# Meshes", "", "| Name | Kind | Vertices | Triangles | Material |", "| --- | --- | ---: | ---: | --- |"];
    for (const m of analysis.meshes) {
      lines.push(
        `| ${escapeMarkdownCell(m.name)} | ${m.kind} | ${m.vertices} | ${m.triangles} | ${escapeMarkdownCell(m.material ?? "—")} |`,
      );
    }
    return lines;
  }

  if (target === "materials") {
    const lines = [
      "# Materials",
      "",
      "| Name | Type | Color | Roughness | Metalness | Opacity | Textures |",
      "| --- | --- | --- | ---: | ---: | ---: | --- |",
    ];
    for (const mat of analysis.materials) {
      lines.push(
        `| ${escapeMarkdownCell(mat.name)} | ${escapeMarkdownCell(mat.type)} | ${mat.color ?? "—"} | ${mat.roughness !== undefined ? fmtNum(mat.roughness) : "—"} | ${mat.metalness !== undefined ? fmtNum(mat.metalness) : "—"} | ${mat.opacity !== undefined ? fmtNum(mat.opacity) : "—"} | ${escapeMarkdownCell(mat.textures?.join(", ") ?? "—")} |`,
      );
    }
    return lines;
  }

  if (target === "animations") {
    const lines = ["# Animations", "", "| Name | Duration (s) | Tracks |", "| --- | ---: | ---: |"];
    for (const anim of analysis.animations) {
      lines.push(`| ${escapeMarkdownCell(anim.name)} | ${fmtNum(anim.duration)} | ${anim.tracks} |`);
    }
    return lines;
  }

  if (target === "layers") {
    const lines = ["# Layers", "", "| Name | Visible | Color | Nodes |", "| --- | --- | --- | ---: |"];
    for (const layer of analysis.layers) {
      lines.push(
        `| ${escapeMarkdownCell(layer.name)} | ${layer.visible ? "yes" : "no"} | ${layer.color ?? "—"} | ${layer.nodeCount} |`,
      );
    }
    return lines;
  }

  throw new AgentError("target-not-found", `Unknown target "${target}".`, { pluginId: PLUGIN_ID });
}

const mesh3dExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    let analysis: Mesh3dAnalysis;
    try {
      analysis = await analyzeMesh3d(context);
    } catch (error) {
      mapError(error);
    }

    const metadata: Record<string, JsonValue> = {
      format: analysis.format,
      sizeBytes: analysis.sizeBytes,
      meshCount: analysis.meshCount,
      totalVertices: analysis.totalVertices,
      totalTriangles: analysis.totalTriangles,
      ...(analysis.totalLines !== undefined ? { totalLines: analysis.totalLines } : {}),
      ...(analysis.totalPoints !== undefined ? { totalPoints: analysis.totalPoints } : {}),
      nodeCount: analysis.nodeCount,
      materialCount: analysis.materialCount,
      animationCount: analysis.animationCount,
      layerCount: analysis.layerCount,
      ...(analysis.bounds
        ? {
            bounds: {
              min: analysis.bounds.min,
              max: analysis.bounds.max,
              size: analysis.bounds.size,
            },
          }
        : {}),
      ...analysis.extra,
    };

    return { metadata, targets: buildTargets(analysis) };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    let analysis: Mesh3dAnalysis;
    try {
      analysis = await analyzeMesh3d(context);
    } catch (error) {
      mapError(error);
    }

    const validTargets = buildTargets(analysis).map((t) => t.id);
    const target = params.target?.trim() || "summary";
    if (!validTargets.includes(target)) {
      throw new AgentError(
        "target-not-found",
        `Unknown target "${target}". Valid targets: ${validTargets.join(", ")}.`,
        { pluginId: PLUGIN_ID },
      );
    }

    let lines = buildTargetLines(analysis, target);
    let filterApplied: boolean | undefined;
    if (params.filter && params.filter.trim().length > 0) {
      const needle = params.filter.toLowerCase();
      lines = lines.filter((line) => line.toLowerCase().includes(needle));
      filterApplied = true;
    }

    const maxBytes = params.maxBytes ?? DEFAULT_READ_MAX_BYTES;
    const page = paginateLines(lines, params.cursor, maxBytes, PLUGIN_ID);

    return {
      contentType: "markdown",
      content: page.content,
      truncated: page.truncated,
      ...(page.nextCursor !== undefined ? { nextCursor: page.nextCursor } : {}),
      ...(filterApplied !== undefined ? { filterApplied } : {}),
    };
  },
};

export default mesh3dExtractor;

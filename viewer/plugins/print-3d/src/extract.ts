import {
  AgentError,
  DEFAULT_READ_MAX_BYTES,
  abortError,
  escapeMarkdownCell,
  isViewerAbortError,
  paginateLines,
  type ExtractContext,
  type InspectPayload,
  type JsonValue,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import { analyze3mf, analyzeAmf, type Print3dAnalysis } from "./extract-parse";

const PLUGIN_ID = "print-3d";
const INPUT_LIMIT = 128 * 1024 * 1024;

function fmtNum(n: number): string {
  return Number.isFinite(n) ? Number(n.toPrecision(5)).toString() : "0";
}

function fmtVec3(v: [number, number, number]): string {
  return `(${fmtNum(v[0])}, ${fmtNum(v[1])}, ${fmtNum(v[2])})`;
}

function mapError(error: unknown): never {
  if (error instanceof AgentError || isViewerAbortError(error)) throw error;
  if (error instanceof RangeError) {
    throw new AgentError("resource-limit", error.message || "3D print model exceeds safety limits.", {
      pluginId: PLUGIN_ID,
      cause: error,
    });
  }
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "Failed to extract 3D print model.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

async function analyzePrint3d(context: ExtractContext): Promise<Print3dAnalysis> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > INPUT_LIMIT) {
    throw new AgentError("resource-limit", "3D print model exceeds the 128 MiB input limit.", {
      pluginId: PLUGIN_ID,
    });
  }

  const head = await context.source.read(0, Math.min(context.source.size, 4096), context.signal);
  if (context.signal.aborted) throw abortError();

  const isZip = head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  if (isZip) return analyze3mf(context);

  const headText = new TextDecoder("utf-8", { fatal: false }).decode(head);
  if (/<amf\b/.test(headText)) return analyzeAmf(context);

  throw new AgentError("invalid-file", "Unrecognized 3D print model format (expected 3MF or AMF).", {
    pluginId: PLUGIN_ID,
  });
}

function buildMetadata(analysis: Print3dAnalysis): Record<string, JsonValue> {
  return {
    format: analysis.format,
    unit: analysis.unit,
    up: analysis.up,
    sizeBytes: analysis.sizeBytes,
    objectCount: analysis.objects.length,
    ...(analysis.format === "3mf"
      ? { buildItemCount: analysis.buildItems.length, zipEntryCount: analysis.zipEntryCount ?? 0 }
      : { volumeCount: analysis.volumeCount ?? 0 }),
    materialCount: analysis.materials.length,
    totalVertices: analysis.totalVertices,
    totalTriangles: analysis.totalTriangles,
    ...(analysis.bounds
      ? { bounds: { min: analysis.bounds.min, max: analysis.bounds.max, size: analysis.bounds.size } }
      : {}),
    metadataEntries: analysis.metadataEntries.length,
  };
}

function buildSummaryLines(analysis: Print3dAnalysis): string[] {
  const lines = [
    `# 3D Print Model (${analysis.format.toUpperCase()})`,
    "",
    `- **Unit**: ${analysis.unit}`,
    `- **Up Axis**: ${analysis.up.toUpperCase()}`,
    `- **Objects**: ${analysis.objects.length}`,
    ...(analysis.format === "3mf"
      ? [
          `- **Build Items**: ${analysis.buildItems.length}`,
          `- **ZIP Entries**: ${analysis.zipEntryCount ?? 0}`,
        ]
      : [`- **Volumes**: ${analysis.volumeCount ?? 0}`]),
    `- **Materials**: ${analysis.materials.length}`,
    `- **Vertices**: ${analysis.totalVertices.toLocaleString("en")}`,
    `- **Triangles**: ${analysis.totalTriangles.toLocaleString("en")}`,
  ];

  if (analysis.bounds) {
    lines.push(`- **Bounding Box Min (${analysis.unit})**: ${fmtVec3(analysis.bounds.min)}`);
    lines.push(`- **Bounding Box Max (${analysis.unit})**: ${fmtVec3(analysis.bounds.max)}`);
    lines.push(`- **Dimensions (${analysis.unit})**: ${fmtVec3(analysis.bounds.size)}`);
  }

  if (analysis.metadataEntries.length > 0) {
    lines.push("", "## Metadata", "");
    for (const entry of analysis.metadataEntries) {
      lines.push(`- **${entry.key}**: ${entry.value}`);
    }
  }
  return lines;
}

function buildTargetLines(analysis: Print3dAnalysis, target: string): string[] {
  if (target === "summary") return buildSummaryLines(analysis);

  if (target === "objects") {
    if (analysis.format === "3mf") {
      const lines = ["| ID | Name | Type | Vertices | Triangles | Components |", "| --- | --- | --- | ---: | ---: | ---: |"];
      for (const obj of analysis.objects) {
        lines.push(
          `| ${escapeMarkdownCell(obj.id)} | ${escapeMarkdownCell(obj.name ?? "—")} | ${escapeMarkdownCell(obj.type ?? "model")} | ${obj.vertices} | ${obj.triangles} | ${obj.components} |`,
        );
      }
      return lines;
    }
    const lines = ["| ID | Name | Vertices | Volumes | Triangles |", "| --- | --- | ---: | ---: | ---: |"];
    for (const obj of analysis.objects) {
      lines.push(
        `| ${escapeMarkdownCell(obj.id)} | ${escapeMarkdownCell(obj.name ?? "—")} | ${obj.vertices} | ${obj.volumes} | ${obj.triangles} |`,
      );
    }
    return lines;
  }

  if (target === "build") {
    if (analysis.format !== "3mf" || analysis.buildItems.length === 0) {
      throw new AgentError("target-not-found", `Target "${target}" is not available for this model.`, {
        pluginId: PLUGIN_ID,
      });
    }
    const lines = ["| # | Object ID | Part Number | Transform |", "| ---: | --- | --- | --- |"];
    analysis.buildItems.forEach((item, idx) => {
      lines.push(
        `| ${idx + 1} | ${escapeMarkdownCell(item.objectId)} | ${escapeMarkdownCell(item.partNumber ?? "—")} | ${escapeMarkdownCell(item.transform ?? "identity")} |`,
      );
    });
    return lines;
  }

  if (target === "materials") {
    if (analysis.materials.length === 0) {
      throw new AgentError("target-not-found", "No materials found in this model.", { pluginId: PLUGIN_ID });
    }
    const lines = ["| ID | Name | Color |", "| --- | --- | --- |"];
    for (const mat of analysis.materials) {
      lines.push(`| ${escapeMarkdownCell(mat.id)} | ${escapeMarkdownCell(mat.name)} | ${escapeMarkdownCell(mat.color ?? "—")} |`);
    }
    return lines;
  }

  if (target === "metadata") {
    if (analysis.metadataEntries.length === 0) {
      throw new AgentError("target-not-found", "No metadata entries found in this model.", { pluginId: PLUGIN_ID });
    }
    const lines = ["| Key | Value |", "| --- | --- |"];
    for (const entry of analysis.metadataEntries) {
      lines.push(`| ${escapeMarkdownCell(entry.key)} | ${escapeMarkdownCell(entry.value)} |`);
    }
    return lines;
  }

  throw new AgentError("target-not-found", `3D print model target not found: "${target}".`, {
    pluginId: PLUGIN_ID,
  });
}

const print3dExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    let analysis: Print3dAnalysis;
    try {
      analysis = await analyzePrint3d(context);
    } catch (error) {
      mapError(error);
    }

    const targets: TargetEntry[] = [
      { id: "summary", title: "3D Print Model Summary", kind: "entry" },
      { id: "objects", title: "Objects", kind: "table", size: analysis.objects.length },
      ...(analysis.format === "3mf" && analysis.buildItems.length > 0
        ? [{ id: "build", title: "Build Items", kind: "table", size: analysis.buildItems.length } satisfies TargetEntry]
        : []),
      ...(analysis.materials.length > 0
        ? [{ id: "materials", title: "Materials", kind: "table", size: analysis.materials.length } satisfies TargetEntry]
        : []),
      ...(analysis.metadataEntries.length > 0
        ? [{ id: "metadata", title: "Model Metadata", kind: "table", size: analysis.metadataEntries.length } satisfies TargetEntry]
        : []),
    ];

    return { metadata: buildMetadata(analysis), targets };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    let analysis: Print3dAnalysis;
    try {
      analysis = await analyzePrint3d(context);
    } catch (error) {
      mapError(error);
    }

    const target = params.target?.trim() || "summary";
    let lines = buildTargetLines(analysis, target);

    let filterApplied: boolean | undefined;
    if (params.filter && params.filter.trim().length > 0) {
      const needle = params.filter.toLowerCase();
      lines = lines.filter((line) => line.toLowerCase().includes(needle));
      filterApplied = true;
    }

    const page = paginateLines(lines, params.cursor, params.maxBytes ?? DEFAULT_READ_MAX_BYTES, PLUGIN_ID);

    return {
      content: page.content,
      contentType: "markdown",
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      truncated: page.truncated,
      ...(filterApplied !== undefined ? { filterApplied } : {}),
    };
  },
};

export default print3dExtractor;

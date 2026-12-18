import {
  AgentError,
  abortError,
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
import {
  analyzeLasOrLaz,
  SAMPLE_ROWS,
  sampleLasPoints,
  sampleLazPoints,
  type LasAnalysis,
  type LasVlrRecord,
} from "./las-extract";
import { parseTextPointCloud, type ParsedTextCloud, type PointFieldInfo } from "./text-parse";

export { parseLasHeaderDetails, parseLasVlrs, type LasHeaderDetails, type LasVlrRecord } from "./las-extract";

const PLUGIN_ID = "point-cloud";

interface TextAnalysis {
  kind: "text";
  parsed: ParsedTextCloud;
}

type CloudAnalysis = LasAnalysis | TextAnalysis;

function mapError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  if (error instanceof RangeError) {
    throw new AgentError("resource-limit", error.message || "Point cloud exceeds resource limits.", {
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
    error instanceof Error ? error.message : "Failed to extract point cloud.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

function fmtNum(n: number): string {
  return Number.isFinite(n) ? Number(n.toPrecision(7)).toString() : "0";
}

function fmtVec3(v: [number, number, number]): string {
  return `(${fmtNum(v[0])}, ${fmtNum(v[1])}, ${fmtNum(v[2])})`;
}

async function analyzeCloud(context: ExtractContext): Promise<CloudAnalysis> {
  if (context.signal.aborted) throw abortError();
  const ext = context.source.name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "las" || ext === "laz") {
    return analyzeLasOrLaz(context, ext);
  }
  if (ext === "pcd" || ext === "xyz") {
    const parsed = await parseTextPointCloud(context.source, ext, context.signal, SAMPLE_ROWS);
    return { kind: "text", parsed };
  }
  throw new ViewerError("invalid-file", `Unsupported point cloud format: "${ext || context.source.name}".`);
}

function buildTargets(analysis: CloudAnalysis): TargetEntry[] {
  const fields = analysis.kind === "las" ? analysis.fields : analysis.parsed.fields;
  const pointCount = analysis.kind === "las" ? analysis.header.pointCount : analysis.parsed.pointCount;
  const targets: TargetEntry[] = [
    { id: "summary", title: "Point Cloud Summary", kind: "entry" },
    { id: "fields", title: "Point Fields", kind: "table", size: fields.length },
  ];
  if (analysis.kind === "las" && analysis.vlrs.length > 0) {
    targets.push({ id: "vlrs", title: "Variable Length Records (VLRs)", kind: "table", size: analysis.vlrs.length });
  }
  targets.push({ id: "sample", title: "Sample Points", kind: "table", size: Math.min(pointCount, SAMPLE_ROWS) });
  return targets;
}

function buildSummaryLines(analysis: CloudAnalysis, sizeBytes: number): string[] {
  if (analysis.kind === "las") {
    const { header, vlrs } = analysis;
    const lines = [
      `# Point Cloud Summary (${analysis.format.toUpperCase()})`,
      "",
      `- **Format**: ${analysis.format.toUpperCase()} (LAS ${header.version}${header.compressed ? ", LAZ compressed" : ""})`,
      `- **Size**: ${sizeBytes.toLocaleString("en")} bytes`,
      `- **Points**: ${header.pointCount.toLocaleString("en")}`,
      `- **Point Format**: ${header.pointFormat} (${header.pointRecordLength} bytes/point)`,
      `- **VLR Count**: ${header.vlrCount}${vlrs.length !== header.vlrCount ? ` (${vlrs.length} parsed)` : ""}`,
      ...(header.systemId ? [`- **System ID**: ${header.systemId}`] : []),
      ...(header.generatingSoftware ? [`- **Generating Software**: ${header.generatingSoftware}`] : []),
      ...(header.creationYear > 0 ? [`- **Creation Date**: Year ${header.creationYear}, Day ${header.creationDay}`] : []),
      `- **Scale**: ${fmtVec3(header.scales)}`,
      `- **Offset**: ${fmtVec3(header.offsets)}`,
    ];
    if (header.bounds) {
      lines.push(`- **Bounding box min**: ${fmtVec3(header.bounds.min)}`);
      lines.push(`- **Bounding box max**: ${fmtVec3(header.bounds.max)}`);
      lines.push(`- **Dimensions**: ${fmtVec3(header.bounds.size)}`);
    }
    return lines;
  }

  const { parsed } = analysis;
  return [
    `# Point Cloud Summary (${parsed.format.toUpperCase()})`,
    "",
    `- **Format**: ${parsed.format.toUpperCase()}`,
    `- **Size**: ${sizeBytes.toLocaleString("en")} bytes`,
    `- **Points**: ${parsed.pointCount.toLocaleString("en")}`,
    `- **Columns**: ${parsed.columns}`,
    ...(parsed.pcdHeader?.version ? [`- **PCD Version**: ${parsed.pcdHeader.version}`] : []),
    ...(parsed.pcdHeader?.dataFormat ? [`- **Data Encoding**: ${parsed.pcdHeader.dataFormat}`] : []),
    ...(parsed.pcdHeader?.width !== undefined ? [`- **Dimensions (W × H)**: ${parsed.pcdHeader.width} × ${parsed.pcdHeader.height ?? 1}`] : []),
    `- **Bounding box min**: ${fmtVec3(parsed.bounds.min)}`,
    `- **Bounding box max**: ${fmtVec3(parsed.bounds.max)}`,
    `- **Dimensions**: ${fmtVec3(parsed.bounds.size)}`,
  ];
}

function buildFieldsLines(fields: PointFieldInfo[]): string[] {
  const lines = ["# Point Fields", "", "| Field | Type | Size (bytes) | Count |", "| --- | --- | ---: | ---: |"];
  for (const f of fields) {
    lines.push(`| ${escapeMarkdownCell(f.name)} | ${escapeMarkdownCell(f.type)} | ${f.size ?? "—"} | ${f.count ?? 1} |`);
  }
  return lines;
}

function buildVlrsLines(vlrs: LasVlrRecord[]): string[] {
  const lines = ["# Variable Length Records (VLRs)", "", "| User ID | Record ID | Length | Description |", "| --- | ---: | ---: | --- |"];
  for (const v of vlrs) {
    lines.push(`| ${escapeMarkdownCell(v.userId)} | ${v.recordId} | ${v.recordLengthAfterHeader} | ${escapeMarkdownCell(v.description || "—")} |`);
  }
  return lines;
}

function buildSampleLines(points: [number, number, number][]): string[] {
  const lines = ["# Sample Points", "", "| # | X | Y | Z |", "| ---: | ---: | ---: | ---: |"];
  for (let i = 0; i < points.length; i++) {
    const [x, y, z] = points[i];
    lines.push(`| ${i} | ${fmtNum(x)} | ${fmtNum(y)} | ${fmtNum(z)} |`);
  }
  return lines;
}

const pointCloudExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    let analysis: CloudAnalysis;
    try {
      analysis = await analyzeCloud(context);
    } catch (error) {
      mapError(error);
    }

    const metadata: Record<string, JsonValue> =
      analysis.kind === "las"
        ? {
            format: analysis.format,
            sizeBytes: context.source.size,
            pointCount: analysis.header.pointCount,
            version: analysis.header.version,
            pointFormat: analysis.header.pointFormat,
            pointRecordLength: analysis.header.pointRecordLength,
            compressed: analysis.header.compressed,
            vlrCount: analysis.header.vlrCount,
            ...(analysis.header.systemId ? { systemId: analysis.header.systemId } : {}),
            ...(analysis.header.generatingSoftware ? { generatingSoftware: analysis.header.generatingSoftware } : {}),
            fields: analysis.fields.map((f) => f.name),
            ...(analysis.header.bounds
              ? {
                  bounds: {
                    min: analysis.header.bounds.min,
                    max: analysis.header.bounds.max,
                    size: analysis.header.bounds.size,
                  },
                }
              : {}),
          }
        : {
            format: analysis.parsed.format,
            sizeBytes: context.source.size,
            pointCount: analysis.parsed.pointCount,
            columns: analysis.parsed.columns,
            fields: analysis.parsed.fields.map((f) => f.name),
            ...(analysis.parsed.pcdHeader?.version ? { version: analysis.parsed.pcdHeader.version } : {}),
            bounds: {
              min: analysis.parsed.bounds.min,
              max: analysis.parsed.bounds.max,
              size: analysis.parsed.bounds.size,
            },
          };

    return { metadata, targets: buildTargets(analysis) };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    let analysis: CloudAnalysis;
    try {
      analysis = await analyzeCloud(context);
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

    let lines: string[];
    try {
      if (target === "summary") {
        lines = buildSummaryLines(analysis, context.source.size);
      } else if (target === "fields") {
        lines = buildFieldsLines(analysis.kind === "las" ? analysis.fields : analysis.parsed.fields);
      } else if (target === "vlrs" && analysis.kind === "las") {
        lines = buildVlrsLines(analysis.vlrs);
      } else if (target === "sample") {
        const points =
          analysis.kind === "text"
            ? analysis.parsed.samplePoints
            : analysis.format === "laz"
              ? await sampleLazPoints(context, analysis.header)
              : await sampleLasPoints(context, analysis.header);
        lines = buildSampleLines(points);
      } else {
        throw new AgentError("target-not-found", `Unknown target "${target}".`, { pluginId: PLUGIN_ID });
      }
    } catch (error) {
      mapError(error);
    }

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

export default pointCloudExtractor;

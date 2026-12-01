import {
  AgentError,
  escapeMarkdownCell,
  paginateLines,
  type ExtractContext,
  type InspectPayload,
  type JsonValue,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import { scanIfc, type IfcHeaderInfo, type ParsedIfcMetadata } from "./step-scanner";

function sortedEntityCounts(counts: ReadonlyMap<string, number>): Array<[string, number]> {
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function buildHeaderJson(header: IfcHeaderInfo): Record<string, JsonValue> {
  return {
    schemas: [...header.schemas],
    name: header.name,
    timeStamp: header.timeStamp,
    description: [...header.description],
    implementationLevel: header.implementationLevel,
    author: [...header.author],
    organization: [...header.organization],
    preprocessorVersion: header.preprocessorVersion,
    originatingSystem: header.originatingSystem,
    authorization: header.authorization,
  };
}

function buildSummaryLines(parsed: ParsedIfcMetadata): string[] {
  const lines: string[] = [];
  const primarySchema = parsed.header.schemas[0] ?? "IFC";
  lines.push(`# IFC Model Summary (${primarySchema})`, "");
  if (parsed.projectName) lines.push(`- **Project**: ${parsed.projectName}`);
  if (parsed.header.name) lines.push(`- **File Name**: ${parsed.header.name}`);
  if (parsed.header.timeStamp) lines.push(`- **Timestamp**: ${parsed.header.timeStamp}`);
  if (parsed.header.originatingSystem) lines.push(`- **Originating System**: ${parsed.header.originatingSystem}`);
  if (parsed.header.description.length > 0) lines.push(`- **Description**: ${parsed.header.description.join("; ")}`);
  lines.push(`- **Total Entities**: ${parsed.totalEntities}`);
  lines.push(`- **Unique Entity Types**: ${parsed.entityCounts.size}`);
  lines.push(`- **Named Root Elements**: ${parsed.namedElements.length}`, "");

  const topEntities = sortedEntityCounts(parsed.entityCounts).slice(0, 20);
  if (topEntities.length > 0) {
    lines.push("## Top Entity Types", "", "| Entity Type | Count |", "| --- | ---: |");
    for (const [type, count] of topEntities) {
      lines.push(`| ${escapeMarkdownCell(type)} | ${count} |`);
    }
    lines.push("");
  }

  if (parsed.namedElements.length > 0) {
    lines.push("## Named Elements (Sample)", "", "| ID | Type | Name |", "| ---: | --- | --- |");
    for (const el of parsed.namedElements.slice(0, 25)) {
      lines.push(`| #${el.id} | ${escapeMarkdownCell(el.type)} | ${escapeMarkdownCell(el.name)} |`);
    }
  }
  return lines;
}

const ifcExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const parsed = await scanIfc(context, {
      collectCounts: true,
      collectNamedElements: true,
    });
    const metadata: Record<string, JsonValue> = {
      schema: parsed.header.schemas[0] ?? "UNKNOWN",
      schemas: [...parsed.header.schemas],
      totalEntities: parsed.totalEntities,
      uniqueEntityTypes: parsed.entityCounts.size,
      namedElementCount: parsed.namedElements.length,
      sizeBytes: context.source.size,
      ...(parsed.projectName ? { projectName: parsed.projectName } : {}),
      ...(parsed.header.name ? { fileName: parsed.header.name } : {}),
      ...(parsed.header.timeStamp ? { timeStamp: parsed.header.timeStamp } : {}),
      ...(parsed.header.originatingSystem ? { originatingSystem: parsed.header.originatingSystem } : {}),
      ...(parsed.header.preprocessorVersion ? { preprocessorVersion: parsed.header.preprocessorVersion } : {}),
      ...(parsed.header.description.length > 0 ? { description: [...parsed.header.description] } : {}),
      ...(parsed.header.author.length > 0 ? { author: [...parsed.header.author] } : {}),
      ...(parsed.header.organization.length > 0 ? { organization: [...parsed.header.organization] } : {}),
    };

    const targets: TargetEntry[] = [
      { id: "summary", title: "Model Summary", kind: "entry", size: parsed.totalEntities },
      { id: "header", title: "STEP Header", kind: "entry" },
      { id: "entities", title: "Entity Type Counts", kind: "table", size: parsed.entityCounts.size },
    ];
    if (parsed.namedElements.length > 0) {
      targets.push({ id: "elements", title: "Named Elements", kind: "table", size: parsed.namedElements.length });
    }
    for (const [type, count] of sortedEntityCounts(parsed.entityCounts).slice(0, 12)) {
      targets.push({ id: `type:${type}`, title: type, kind: "entity-type", size: count });
    }

    return { metadata, targets };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const target = params.target?.trim() || "summary";

    let lines: string[];
    let contentType: ReadResult["contentType"] = "markdown";

    if (target === "summary") {
      const parsed = await scanIfc(context, {
        collectCounts: true,
        collectNamedElements: true,
      });
      lines = buildSummaryLines(parsed);
    } else if (target === "header") {
      const parsed = await scanIfc(context, { headerOnly: true });
      lines = JSON.stringify(buildHeaderJson(parsed.header), null, 2).split("\n");
      contentType = "json";
    } else if (target === "entities") {
      const parsed = await scanIfc(context, { collectCounts: true });
      lines = ["| Entity Type | Count |", "| --- | ---: |"];
      for (const [type, count] of sortedEntityCounts(parsed.entityCounts)) {
        lines.push(`| ${escapeMarkdownCell(type)} | ${count} |`);
      }
    } else if (target === "elements") {
      const parsed = await scanIfc(context, { collectNamedElements: true });
      lines = ["| ID | Type | GlobalId | Name |", "| ---: | --- | --- | --- |"];
      for (const el of parsed.namedElements) {
        lines.push(
          `| #${el.id} | ${escapeMarkdownCell(el.type)} | ${escapeMarkdownCell(el.globalId)} | ${escapeMarkdownCell(el.name)} |`,
        );
      }
    } else if (target.startsWith("type:")) {
      const entityType = target.slice(5).trim().toUpperCase();
      if (!entityType) {
        throw new AgentError("target-not-found", `IFC entity type "${entityType}" not found.`, { pluginId: "ifc" });
      }
      const parsed = await scanIfc(context, { targetEntityType: entityType });
      if (parsed.matchedInstances.length === 0) {
        throw new AgentError("target-not-found", `IFC entity type "${entityType}" not found.`, { pluginId: "ifc" });
      }
      lines = [...parsed.matchedInstances];
      contentType = "text";
    } else {
      throw new AgentError("target-not-found", `IFC target not found: "${target}".`, { pluginId: "ifc" });
    }

    let filterApplied: boolean | undefined;
    if (params.filter && params.filter.trim().length > 0) {
      const needle = params.filter.toLowerCase();
      lines = lines.filter((line) => line.toLowerCase().includes(needle));
      filterApplied = true;
    }

    const page = paginateLines(lines, params.cursor, params.maxBytes, "ifc");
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

export default ifcExtractor;

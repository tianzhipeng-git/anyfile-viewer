import {
  AgentError,
  abortError,
  createSessionExtractor,
  escapeMarkdownCell,
  paginateLines,
  type ExtractContext,
  type ExtractorSession,
  type InspectPayload,
  type JsonValue,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import { getSpatialPath } from "./bim-model";
import { scanIfc, type IfcHeaderInfo, type ParsedIfcMetadata } from "./step-scanner";
import type { IfcBimData, IfcPropertySetData, IfcSpatialNode } from "./types";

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

function formatSpatialNodeLabel(node: IfcSpatialNode): string {
  const parts = [`**${node.name}**`, `\`${node.type}\``, `(#${node.id})`];
  if (node.longName && node.longName !== node.name) parts.push(`— ${node.longName}`);
  if (node.elevation !== undefined) parts.push(`[elevation: ${node.elevation}]`);
  if (node.elementIds.length > 0) parts.push(`(${node.elementIds.length} elements)`);
  return parts.join(" ");
}

function appendSpatialTreeLines(
  lines: string[],
  nodes: readonly IfcSpatialNode[],
  bim: IfcBimData,
  includeElements: boolean,
  depth = 0,
): void {
  const indent = "  ".repeat(depth);
  for (const node of nodes) {
    lines.push(`${indent}- ${formatSpatialNodeLabel(node)}`);
    if (includeElements) {
      for (const elemId of node.elementIds) {
        const el = bim.elements[elemId];
        const psetSuffix = el && el.psetIds.length > 0 ? ` (${el.psetIds.length} psets)` : "";
        lines.push(`${indent}  - #${elemId} \`${el?.type ?? "IFCELEMENT"}\` ${el?.name ?? `#${elemId}`}${psetSuffix}`);
      }
    }
    if (node.children.length > 0) {
      appendSpatialTreeLines(lines, node.children, bim, includeElements, depth + 1);
    }
  }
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
  lines.push(`- **Named Root Elements**: ${parsed.namedElements.length}`);
  if (parsed.bim) {
    lines.push(`- **Spatial Nodes**: ${parsed.bim.spatialNodeCount}`);
    if (parsed.bim.storeyCount > 0) lines.push(`- **Building Storeys**: ${parsed.bim.storeyCount}`);
    lines.push(`- **Property / Quantity Sets**: ${parsed.bim.propertySetCount}`);
  }
  lines.push("");

  if (parsed.bim && parsed.bim.spatialRoots.length > 0) {
    lines.push("## Spatial Hierarchy", "");
    const treeLines: string[] = [];
    appendSpatialTreeLines(treeLines, parsed.bim.spatialRoots, parsed.bim, false);
    lines.push(...treeLines.slice(0, 40), "");
  }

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

function buildHierarchyLines(bim: IfcBimData): string[] {
  const lines: string[] = ["# Spatial Hierarchy", ""];
  if (bim.spatialRoots.length === 0) {
    lines.push("No spatial structure entities found.");
    return lines;
  }
  appendSpatialTreeLines(lines, bim.spatialRoots, bim, true);
  if (bim.truncated) {
    lines.push("", "_Note: BIM metadata reached extraction caps and was truncated._");
  }
  return lines;
}

function buildPropertiesTableLines(bim: IfcBimData): string[] {
  const lines: string[] = [
    "| Element ID | Element Type | Element Name | Property Set | Property | Value |",
    "| ---: | --- | --- | --- | --- | --- |",
  ];
  const referencedPsets = new Set<number>();

  const sortedElements = Object.values(bim.elements).sort((a, b) => a.id - b.id);
  for (const el of sortedElements) {
    for (const psetId of el.psetIds) {
      const pset = bim.propertySets[psetId];
      if (!pset) continue;
      referencedPsets.add(psetId);
      if (pset.properties.length === 0) {
        lines.push(
          `| #${el.id} | ${escapeMarkdownCell(el.type)} | ${escapeMarkdownCell(el.name)} | ${escapeMarkdownCell(pset.name)} | — | — |`,
        );
        continue;
      }
      for (const prop of pset.properties) {
        lines.push(
          `| #${el.id} | ${escapeMarkdownCell(el.type)} | ${escapeMarkdownCell(el.name)} | ${escapeMarkdownCell(pset.name)} | ${escapeMarkdownCell(prop.name)} | ${escapeMarkdownCell(prop.value)} |`,
        );
      }
    }
  }

  for (const pset of Object.values(bim.propertySets)) {
    if (referencedPsets.has(pset.id)) continue;
    for (const prop of pset.properties) {
      lines.push(
        `| — | — | — | ${escapeMarkdownCell(pset.name)} | ${escapeMarkdownCell(prop.name)} | ${escapeMarkdownCell(prop.value)} |`,
      );
    }
  }
  return lines;
}

function buildPsetTargetLines(bim: IfcBimData, selector: string): string[] | null {
  const trimmed = selector.trim();
  if (!trimmed) return null;

  let matched: IfcPropertySetData[] = [];
  const idMatch = /^#?(\d+)$/.exec(trimmed);
  if (idMatch) {
    const pset = bim.propertySets[Number(idMatch[1])];
    if (pset) matched = [pset];
  }
  if (matched.length === 0) {
    const needle = trimmed.toLowerCase();
    matched = Object.values(bim.propertySets).filter((pset) => pset.name.toLowerCase() === needle);
  }
  if (matched.length === 0) return null;

  const psetOwners = new Map<number, number[]>();
  for (const el of Object.values(bim.elements)) {
    for (const psetId of el.psetIds) {
      let list = psetOwners.get(psetId);
      if (!list) {
        list = [];
        psetOwners.set(psetId, list);
      }
      list.push(el.id);
    }
  }

  const lines: string[] = [];
  for (const pset of matched) {
    lines.push(`## ${pset.name} (#${pset.id}, ${pset.kind === "quantity" ? "IfcElementQuantity" : "IfcPropertySet"})`, "");
    const owners = psetOwners.get(pset.id) ?? [];
    if (owners.length > 0) {
      const ownerLabels = owners.slice(0, 25).map((id) => {
        const el = bim.elements[id];
        return el ? `#${id} ${el.name} (${el.type})` : `#${id}`;
      });
      const more = owners.length > 25 ? ` (+${owners.length - 25} more)` : "";
      lines.push(`- **Applies To**: ${ownerLabels.join(", ")}${more}`, "");
    }
    if (pset.properties.length > 0) {
      lines.push("| Property | Value | Type |", "| --- | --- | --- |");
      for (const prop of pset.properties) {
        lines.push(
          `| ${escapeMarkdownCell(prop.name)} | ${escapeMarkdownCell(prop.value)} | ${escapeMarkdownCell(prop.valueType ?? "")} |`,
        );
      }
      lines.push("");
    }
  }
  return lines;
}

function buildElementTargetLines(parsed: ParsedIfcMetadata, selector: string): string[] | null {
  const idMatch = /^#?(\d+)$/.exec(selector.trim());
  if (!idMatch) return null;
  const targetId = Number(idMatch[1]);
  const bim = parsed.bim;
  const el = bim?.elements[targetId];
  const fallback = !el ? parsed.namedElements.find((item) => item.id === targetId) : undefined;
  if (!el && !fallback) return null;

  const name = el?.name ?? fallback!.name;
  const type = el?.type ?? fallback!.type;
  const globalId = el?.globalId ?? fallback?.globalId;

  const lines: string[] = [`# ${name} (#${targetId})`, "", `- **Type**: \`${type}\``];
  if (globalId) lines.push(`- **GlobalId**: \`${globalId}\``);
  if (bim && el) {
    const path = getSpatialPath(bim, targetId);
    if (path.length > 0) lines.push(`- **Spatial Path**: ${path.join(" / ")}`);
  }
  lines.push("");

  const psetIds = el?.psetIds ?? [];
  if (psetIds.length === 0) {
    lines.push("_No attached property sets or quantities._");
    return lines;
  }

  for (const psetId of psetIds) {
    const pset = bim?.propertySets[psetId];
    if (!pset) continue;
    lines.push(`## ${pset.name}`, "", "| Property | Value |", "| --- | --- |");
    for (const prop of pset.properties) {
      lines.push(`| ${escapeMarkdownCell(prop.name)} | ${escapeMarkdownCell(prop.value)} |`);
    }
    lines.push("");
  }
  return lines;
}

function collectTopPsetNames(bim: IfcBimData, limit: number): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const pset of Object.values(bim.propertySets)) {
    counts.set(pset.name, (counts.get(pset.name) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit);
}

async function openIfcSession(context: ExtractContext): Promise<ExtractorSession> {
  if (context.signal.aborted) throw abortError();
  let fullScan: ParsedIfcMetadata | undefined;
  const typeCache = new Map<string, readonly string[]>();
  const fileSize = context.source.size;

  async function getFullScan(signal: AbortSignal): Promise<ParsedIfcMetadata> {
    if (signal.aborted) throw abortError();
    if (!fullScan) {
      fullScan = await scanIfc(
        { ...context, signal },
        { collectCounts: true, collectNamedElements: true, collectBim: true },
      );
    }
    return fullScan;
  }

  return {
    async inspect(signal: AbortSignal): Promise<InspectPayload> {
      const parsed = await getFullScan(signal);
      const bim = parsed.bim!;
      const metadata: Record<string, JsonValue> = {
        schema: parsed.header.schemas[0] ?? "UNKNOWN",
        schemas: [...parsed.header.schemas],
        totalEntities: parsed.totalEntities,
        uniqueEntityTypes: parsed.entityCounts.size,
        namedElementCount: parsed.namedElements.length,
        spatialNodeCount: bim.spatialNodeCount,
        propertySetCount: bim.propertySetCount,
        sizeBytes: fileSize,
        ...(bim.storeyCount > 0 ? { storeyCount: bim.storeyCount } : {}),
        ...(bim.truncated ? { bimTruncated: true } : {}),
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
      ];
      if (bim.spatialNodeCount > 0) {
        targets.push({ id: "hierarchy", title: "Spatial Hierarchy", kind: "tree", size: bim.spatialNodeCount });
      }
      if (bim.propertySetCount > 0) {
        targets.push({ id: "properties", title: "BIM Property Sets", kind: "table", size: bim.propertySetCount });
      }
      targets.push({ id: "entities", title: "Entity Type Counts", kind: "table", size: parsed.entityCounts.size });
      if (parsed.namedElements.length > 0) {
        targets.push({ id: "elements", title: "Named Elements", kind: "table", size: parsed.namedElements.length });
      }
      for (const [name, count] of collectTopPsetNames(bim, 8)) {
        targets.push({ id: `pset:${name}`, title: name, kind: "entry", size: count });
      }
      for (const [type, count] of sortedEntityCounts(parsed.entityCounts).slice(0, 12)) {
        targets.push({ id: `type:${type}`, title: type, kind: "entity-type", size: count });
      }

      return { metadata, targets };
    },

    async read(params: ReadParams, signal: AbortSignal): Promise<ReadResult> {
      if (signal.aborted) throw abortError();
      const target = params.target?.trim() || "summary";

      let lines: string[];
      let contentType: ReadResult["contentType"] = "markdown";

      if (target === "summary") {
        lines = buildSummaryLines(await getFullScan(signal));
      } else if (target === "header") {
        const header = fullScan
          ? fullScan.header
          : (await scanIfc({ ...context, signal }, { headerOnly: true })).header;
        lines = JSON.stringify(buildHeaderJson(header), null, 2).split("\n");
        contentType = "json";
      } else if (target === "hierarchy") {
        lines = buildHierarchyLines((await getFullScan(signal)).bim!);
      } else if (target === "properties") {
        lines = buildPropertiesTableLines((await getFullScan(signal)).bim!);
      } else if (target === "entities") {
        const parsed = await getFullScan(signal);
        lines = ["| Entity Type | Count |", "| --- | ---: |"];
        for (const [type, count] of sortedEntityCounts(parsed.entityCounts)) {
          lines.push(`| ${escapeMarkdownCell(type)} | ${count} |`);
        }
      } else if (target === "elements") {
        const parsed = await getFullScan(signal);
        lines = ["| ID | Type | GlobalId | Name |", "| ---: | --- | --- | --- |"];
        for (const el of parsed.namedElements) {
          lines.push(
            `| #${el.id} | ${escapeMarkdownCell(el.type)} | ${escapeMarkdownCell(el.globalId)} | ${escapeMarkdownCell(el.name)} |`,
          );
        }
      } else if (target.startsWith("pset:")) {
        const parsed = await getFullScan(signal);
        const matched = buildPsetTargetLines(parsed.bim!, target.slice(5));
        if (!matched) {
          throw new AgentError("target-not-found", `IFC property set "${target.slice(5)}" not found.`, {
            pluginId: "ifc",
          });
        }
        lines = matched;
      } else if (target.startsWith("element:")) {
        const parsed = await getFullScan(signal);
        const matched = buildElementTargetLines(parsed, target.slice(8));
        if (!matched) {
          throw new AgentError("target-not-found", `IFC element "${target.slice(8)}" not found.`, { pluginId: "ifc" });
        }
        lines = matched;
      } else if (target.startsWith("type:")) {
        const entityType = target.slice(5).trim().toUpperCase();
        if (!entityType) {
          throw new AgentError("target-not-found", `IFC entity type "${entityType}" not found.`, { pluginId: "ifc" });
        }
        let instances = typeCache.get(entityType);
        if (!instances) {
          const parsed = await scanIfc({ ...context, signal }, { targetEntityType: entityType });
          instances = [...parsed.matchedInstances];
          typeCache.set(entityType, instances);
        }
        if (instances.length === 0) {
          throw new AgentError("target-not-found", `IFC entity type "${entityType}" not found.`, { pluginId: "ifc" });
        }
        lines = [...instances];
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

    dispose() {},
  };
}

const ifcExtractor: StructuredExtractor = createSessionExtractor(openIfcSession);

export default ifcExtractor;

import {
  AgentError,
  abortError,
  escapeMarkdownCell,
  isViewerAbortError,
  paginateLines,
  readBlob,
  type ExtractContext,
  type InspectPayload,
  type JsonValue,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import { isIfcHeader } from "./probe";

const MAX_EXTRACT_BYTES = 128 * 1024 * 1024;
const MAX_NAMED_ELEMENTS = 5_000;
const MAX_STORED_INSTANCES_PER_TYPE = 500;

interface IfcHeaderInfo {
  readonly description: readonly string[];
  readonly implementationLevel: string;
  readonly name: string;
  readonly timeStamp: string;
  readonly author: readonly string[];
  readonly organization: readonly string[];
  readonly preprocessorVersion: string;
  readonly originatingSystem: string;
  readonly authorization: string;
  readonly schemas: readonly string[];
}

interface IfcNamedElement {
  readonly id: number;
  readonly type: string;
  readonly globalId: string;
  readonly name: string;
}

interface ParsedIfcMetadata {
  readonly header: IfcHeaderInfo;
  readonly projectName?: string;
  readonly totalEntities: number;
  readonly entityCounts: ReadonlyMap<string, number>;
  readonly namedElements: readonly IfcNamedElement[];
  readonly instancesByType: ReadonlyMap<string, readonly string[]>;
}

function decodeStepString(raw: string): string {
  let out = raw.replace(/''/g, "'");
  out = out.replace(/\\X2\\([0-9A-Fa-f]+)\\X0\\/g, (_, hex: string) => {
    let decoded = "";
    for (let i = 0; i + 4 <= hex.length; i += 4) {
      decoded += String.fromCharCode(Number.parseInt(hex.slice(i, i + 4), 16));
    }
    return decoded;
  });
  out = out.replace(/\\X4\\([0-9A-Fa-f]+)\\X0\\/g, (_, hex: string) => {
    let decoded = "";
    for (let i = 0; i + 8 <= hex.length; i += 8) {
      decoded += String.fromCodePoint(Number.parseInt(hex.slice(i, i + 8), 16));
    }
    return decoded;
  });
  return out;
}

/** Strips STEP block comments outside single-quoted string literals. */
function stripStepComments(input: string): string {
  let out = "";
  let inString = false;
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (inString) {
      out += ch;
      if (ch === "'") {
        if (input[i + 1] === "'") {
          out += "'";
          i += 2;
          continue;
        }
        inString = false;
      }
      i += 1;
      continue;
    }
    if (ch === "'") {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      const end = input.indexOf("*/", i + 2);
      if (end === -1) break;
      out += " ";
      i = end + 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** Splits top-level comma-separated STEP arguments inside parentheses. */
function splitStepArgs(argsText: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let inString = false;
  let start = 0;
  for (let i = 0; i < argsText.length; i += 1) {
    const ch = argsText[i]!;
    if (inString) {
      if (ch === "'") {
        if (argsText[i + 1] === "'") {
          i += 1;
        } else {
          inString = false;
        }
      }
      continue;
    }
    if (ch === "'") {
      inString = true;
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      args.push(argsText.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = argsText.slice(start).trim();
  if (tail.length > 0 || args.length > 0) args.push(tail);
  return args;
}

function parseStepScalarString(token: string | undefined): string {
  if (!token) return "";
  const trimmed = token.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return decodeStepString(trimmed.slice(1, -1));
  }
  return "";
}

function parseStepStringList(token: string | undefined): string[] {
  if (!token) return [];
  const trimmed = token.trim();
  if (!trimmed.startsWith("(") || !trimmed.endsWith(")")) {
    const single = parseStepScalarString(trimmed);
    return single ? [single] : [];
  }
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  return splitStepArgs(inner).map(parseStepScalarString).filter(Boolean);
}

function extractHeaderCall(headerSection: string, name: string): string[] {
  const match = new RegExp(`\\b${name}\\s*\\(([\\s\\S]*?)\\)\\s*;`, "i").exec(headerSection);
  return match ? splitStepArgs(match[1]!) : [];
}

function parseHeaderSection(headerSection: string): IfcHeaderInfo {
  const descArgs = extractHeaderCall(headerSection, "FILE_DESCRIPTION");
  const nameArgs = extractHeaderCall(headerSection, "FILE_NAME");
  const schemaArgs = extractHeaderCall(headerSection, "FILE_SCHEMA");
  return {
    description: parseStepStringList(descArgs[0]),
    implementationLevel: parseStepScalarString(descArgs[1]),
    name: parseStepScalarString(nameArgs[0]),
    timeStamp: parseStepScalarString(nameArgs[1]),
    author: parseStepStringList(nameArgs[2]),
    organization: parseStepStringList(nameArgs[3]),
    preprocessorVersion: parseStepScalarString(nameArgs[4]),
    originatingSystem: parseStepScalarString(nameArgs[5]),
    authorization: parseStepScalarString(nameArgs[6]),
    schemas: parseStepStringList(schemaArgs[0]),
  };
}

function parseIfcText(text: string): ParsedIfcMetadata {
  const cleaned = stripStepComments(text);
  const headerMatch = /\bHEADER\s*;([\s\S]*?)\bENDSEC\s*;/i.exec(cleaned);
  const header = parseHeaderSection(headerMatch?.[1] ?? "");

  const dataStartMatch = /\bDATA\s*;/i.exec(cleaned);
  const dataBody = dataStartMatch ? cleaned.slice(dataStartMatch.index + dataStartMatch[0].length) : "";
  const endSecIndex = dataBody.search(/\bENDSEC\s*;/i);
  const dataSection = endSecIndex >= 0 ? dataBody.slice(0, endSecIndex) : dataBody;

  const entityCounts = new Map<string, number>();
  const instancesByType = new Map<string, string[]>();
  const namedElements: IfcNamedElement[] = [];
  let projectName: string | undefined;
  let totalEntities = 0;

  const entityPattern = /#(\d+)\s*=\s*([A-Z0-9_]+)\s*\(([^;]*)\)\s*;/gi;
  let match: RegExpExecArray | null;
  while ((match = entityPattern.exec(dataSection)) !== null) {
    const id = Number(match[1]);
    const type = match[2]!.toUpperCase();
    const rawArgs = match[3]!;
    totalEntities += 1;
    entityCounts.set(type, (entityCounts.get(type) ?? 0) + 1);

    let list = instancesByType.get(type);
    if (!list) {
      list = [];
      instancesByType.set(type, list);
    }
    if (list.length < MAX_STORED_INSTANCES_PER_TYPE) {
      const compactArgs = rawArgs.replace(/\s+/g, " ").trim();
      const preview = compactArgs.length > 200 ? `${compactArgs.slice(0, 197)}...` : compactArgs;
      list.push(`#${id}=${type}(${preview});`);
    }

    // IFC Root entities (IfcProject, IfcWall, IfcDoor, IfcBuildingElementProxy, ...) carry
    // (GlobalId, OwnerHistory, Name, ...) as their first 3 attributes.
    const args = splitStepArgs(rawArgs);
    const globalId = parseStepScalarString(args[0]);
    const name = parseStepScalarString(args[2]);
    if (globalId.length === 22) {
      if (type === "IFCPROJECT" && name && !projectName) {
        projectName = name;
      }
      if (name && namedElements.length < MAX_NAMED_ELEMENTS) {
        namedElements.push({ id, type, globalId, name });
      }
    }
  }

  return { header, projectName, totalEntities, entityCounts, namedElements, instancesByType };
}

async function loadAndParseIfc(context: ExtractContext): Promise<ParsedIfcMetadata> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > MAX_EXTRACT_BYTES) {
    throw new AgentError("resource-limit", "IFC file exceeds the 128 MiB extraction limit.", { pluginId: "ifc" });
  }
  let bytes: Uint8Array;
  try {
    bytes = await readBlob(context.file, context.signal);
  } catch (error) {
    if (isViewerAbortError(error)) throw error;
    throw new AgentError("invalid-file", "Failed to read IFC file.", { pluginId: "ifc", cause: error });
  }
  if (context.signal.aborted) throw abortError();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const headerSlice = decoder.decode(bytes.subarray(0, Math.min(bytes.byteLength, 65_536)));
  if (!isIfcHeader(headerSlice)) {
    throw new AgentError("invalid-file", "The file is not a valid IFC (ISO-10303-21) document.", { pluginId: "ifc" });
  }
  return parseIfcText(decoder.decode(bytes));
}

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
    const parsed = await loadAndParseIfc(context);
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
    const parsed = await loadAndParseIfc(context);
    const target = params.target?.trim() || "summary";

    let lines: string[];
    let contentType: ReadResult["contentType"] = "markdown";

    if (target === "summary") {
      lines = buildSummaryLines(parsed);
    } else if (target === "header") {
      lines = JSON.stringify(buildHeaderJson(parsed.header), null, 2).split("\n");
      contentType = "json";
    } else if (target === "entities") {
      lines = ["| Entity Type | Count |", "| --- | ---: |"];
      for (const [type, count] of sortedEntityCounts(parsed.entityCounts)) {
        lines.push(`| ${escapeMarkdownCell(type)} | ${count} |`);
      }
    } else if (target === "elements") {
      lines = ["| ID | Type | GlobalId | Name |", "| ---: | --- | --- | --- |"];
      for (const el of parsed.namedElements) {
        lines.push(
          `| #${el.id} | ${escapeMarkdownCell(el.type)} | ${escapeMarkdownCell(el.globalId)} | ${escapeMarkdownCell(el.name)} |`,
        );
      }
    } else if (target.startsWith("type:")) {
      const entityType = target.slice(5).trim().toUpperCase();
      const instances = parsed.instancesByType.get(entityType);
      if (!instances) {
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
};

export default ifcExtractor;

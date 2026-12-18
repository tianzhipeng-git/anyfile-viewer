export type CadFormat = "step" | "iges" | "brep";

export interface StepHeaderInfo {
  format: "step";
  description: string[];
  implementationLevel?: string;
  fileName?: string;
  timeStamp?: string;
  author: string[];
  organization: string[];
  preprocessorVersion?: string;
  originatingSystem?: string;
  authorization?: string;
  schemas: string[];
  entityCount: number;
}

export interface IgesHeaderInfo {
  format: "iges";
  startComments: string[];
  productIdSender?: string;
  fileName?: string;
  nativeSystemId?: string;
  preprocessorVersion?: string;
  unitsFlag?: number;
  units?: string;
  timeStamp?: string;
  author?: string;
  organization?: string;
}

export interface BrepHeaderInfo {
  format: "brep";
  headerType: string;
  version?: string;
  sections: Record<string, number>;
}

export type CadHeaderInfo = StepHeaderInfo | IgesHeaderInfo | BrepHeaderInfo;

const HEADER_SCAN_BYTES = 256 * 1024;

const IGES_UNITS: Record<number, string> = {
  1: "inch",
  2: "millimeter",
  4: "foot",
  5: "mile",
  6: "meter",
  7: "kilometer",
  8: "mil",
  9: "micron",
  10: "centimeter",
  11: "microinch",
};

const BREP_SECTION_RE =
  /^(Locations|Curve2ds|Curves|Polygon3D|PolygonOnTriangulations|Surfaces|Triangulations|TShapes)\s+(\d+)\b/;

export function detectCadFormat(bytes: Uint8Array, fileName: string): CadFormat | null {
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 4096));
  const ext = fileName.split(".").pop()?.toLowerCase();

  if (ext === "step" || ext === "stp") {
    return /ISO-10303-21\s*;/.test(head) ? "step" : null;
  }
  if (ext === "brep") {
    return /DBRep_DrawableShape|CASCADE Topology/.test(head) ? "brep" : null;
  }
  if (ext === "iges" || ext === "igs") {
    return head.split(/\r?\n/).some((line) => line.length >= 73 && line[72] === "S") ? "iges" : null;
  }

  if (/ISO-10303-21\s*;/.test(head)) return "step";
  if (/DBRep_DrawableShape|CASCADE Topology/.test(head)) return "brep";
  if (head.split(/\r?\n/).some((line) => line.length >= 73 && line[72] === "S")) return "iges";
  return null;
}

function stripStepComments(input: string): string {
  let out = "";
  let inString = false;
  let commentDepth = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    const next = input[i + 1];
    if (commentDepth > 0) {
      if (ch === "/" && next === "*") {
        commentDepth += 1;
        i += 1;
      } else if (ch === "*" && next === "/") {
        commentDepth -= 1;
        i += 1;
      }
      continue;
    }
    if (inString) {
      out += ch;
      if (ch === "'") {
        if (next === "'") {
          out += next;
          i += 1;
        } else {
          inString = false;
        }
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      commentDepth = 1;
      i += 1;
      continue;
    }
    if (ch === "'") inString = true;
    out += ch;
  }
  return out;
}

function unquoteStepString(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function splitTopLevel(input: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let inString = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (inString) {
      current += ch;
      if (ch === "'") {
        if (input[i + 1] === "'") {
          current += "'";
          i += 1;
        } else {
          inString = false;
        }
      }
      continue;
    }
    if (ch === "'") {
      inString = true;
      current += ch;
    } else if (ch === "(") {
      depth += 1;
      current += ch;
    } else if (ch === ")") {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0 || parts.length > 0) {
    parts.push(current.trim());
  }
  return parts;
}

function parseStepStringList(raw: string | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed.startsWith("(") || !trimmed.endsWith(")")) {
    const single = unquoteStepString(trimmed);
    return single ? [single] : [];
  }
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  return splitTopLevel(inner)
    .map(unquoteStepString)
    .filter((item) => item.length > 0);
}

function extractStepCallArgs(section: string, fnName: string): string[] | null {
  const re = new RegExp(`\\b${fnName}\\s*\\(`, "i");
  const match = re.exec(section);
  if (!match) return null;
  let i = match.index + match[0].length;
  let depth = 1;
  let inString = false;
  const start = i;
  for (; i < section.length; i += 1) {
    const ch = section[i]!;
    if (inString) {
      if (ch === "'") {
        if (section[i + 1] === "'") i += 1;
        else inString = false;
      }
      continue;
    }
    if (ch === "'") inString = true;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        return splitTopLevel(section.slice(start, i));
      }
    }
  }
  return null;
}

function countStepEntities(bytes: Uint8Array): number {
  let count = 0;
  let atLineStart = true;
  let i = 0;
  const len = bytes.length;
  while (i < len) {
    const b = bytes[i]!;
    if (b === 0x0a || b === 0x0d) {
      atLineStart = true;
      i += 1;
      continue;
    }
    if (atLineStart) {
      if (b === 0x20 || b === 0x09) {
        i += 1;
        continue;
      }
      atLineStart = false;
      if (b === 0x23) {
        // '#' followed by one or more digits, optional spaces, then '='
        let j = i + 1;
        let digits = 0;
        while (j < len && bytes[j]! >= 0x30 && bytes[j]! <= 0x39) {
          digits += 1;
          j += 1;
        }
        if (digits > 0) {
          while (j < len && (bytes[j] === 0x20 || bytes[j] === 0x09)) j += 1;
          if (j < len && bytes[j] === 0x3d) {
            count += 1;
            i = j + 1;
            continue;
          }
        }
      }
    }
    i += 1;
  }
  return count;
}

function parseStepHeader(bytes: Uint8Array): StepHeaderInfo | null {
  const sample = new TextDecoder("utf-8", { fatal: false }).decode(
    bytes.subarray(0, Math.min(bytes.length, HEADER_SCAN_BYTES)),
  );
  const cleaned = stripStepComments(sample);
  const headerMatch = /\bHEADER\s*;([\s\S]*?)\bENDSEC\s*;/i.exec(cleaned);
  if (!headerMatch) return null;
  const body = headerMatch[1] ?? "";

  const descArgs = extractStepCallArgs(body, "FILE_DESCRIPTION");
  const nameArgs = extractStepCallArgs(body, "FILE_NAME");
  const schemaArgs = extractStepCallArgs(body, "FILE_SCHEMA");

  const optStr = (val: string | undefined) => {
    if (!val) return undefined;
    const s = unquoteStepString(val);
    return s.length > 0 ? s : undefined;
  };

  return {
    format: "step",
    description: parseStepStringList(descArgs?.[0]),
    implementationLevel: optStr(descArgs?.[1]),
    fileName: optStr(nameArgs?.[0]),
    timeStamp: optStr(nameArgs?.[1]),
    author: parseStepStringList(nameArgs?.[2]),
    organization: parseStepStringList(nameArgs?.[3]),
    preprocessorVersion: optStr(nameArgs?.[4]),
    originatingSystem: optStr(nameArgs?.[5]),
    authorization: optStr(nameArgs?.[6]),
    schemas: parseStepStringList(schemaArgs?.[0]),
    entityCount: countStepEntities(bytes),
  };
}

function parseIgesGlobalFields(globalText: string): string[] {
  let pos = 0;
  const skipWs = () => {
    while (pos < globalText.length && (globalText[pos] === " " || globalText[pos] === "\t")) pos += 1;
  };

  const readHollerith = (): string | null => {
    const start = pos;
    let digits = "";
    while (pos < globalText.length && globalText[pos]! >= "0" && globalText[pos]! <= "9") {
      digits += globalText[pos]!;
      pos += 1;
    }
    if (digits.length > 0 && globalText[pos] === "H") {
      pos += 1;
      const len = Number.parseInt(digits, 10);
      const value = globalText.slice(pos, pos + len);
      pos += len;
      return value;
    }
    pos = start;
    return null;
  };

  skipWs();
  let paramDelim = ",";
  let recordDelim = ";";

  // Field 1: parameter delimiter
  if (globalText[pos] === ",") {
    pos += 1;
  } else {
    const h = readHollerith();
    if (h !== null && h.length > 0) {
      paramDelim = h[0]!;
      skipWs();
      if (globalText[pos] === paramDelim) pos += 1;
    }
  }

  // Field 2: record delimiter
  skipWs();
  if (globalText[pos] === paramDelim) {
    pos += 1;
  } else {
    const h = readHollerith();
    if (h !== null && h.length > 0) {
      recordDelim = h[0]!;
      skipWs();
      if (globalText[pos] === paramDelim) pos += 1;
    }
  }

  const fields: string[] = [paramDelim, recordDelim];
  while (pos < globalText.length && fields.length < 32) {
    skipWs();
    if (pos >= globalText.length || globalText[pos] === recordDelim) break;
    if (globalText[pos] === paramDelim) {
      fields.push("");
      pos += 1;
      continue;
    }
    const h = readHollerith();
    if (h !== null) {
      fields.push(h.trim());
      skipWs();
      if (globalText[pos] === paramDelim) pos += 1;
      else if (globalText[pos] === recordDelim) break;
      continue;
    }
    let raw = "";
    while (pos < globalText.length && globalText[pos] !== paramDelim && globalText[pos] !== recordDelim) {
      raw += globalText[pos]!;
      pos += 1;
    }
    fields.push(raw.trim());
    if (globalText[pos] === paramDelim) pos += 1;
    else if (globalText[pos] === recordDelim) break;
  }

  return fields;
}

function parseIgesHeader(bytes: Uint8Array): IgesHeaderInfo | null {
  const sample = new TextDecoder("utf-8", { fatal: false }).decode(
    bytes.subarray(0, Math.min(bytes.length, HEADER_SCAN_BYTES)),
  );
  const lines = sample.split(/\r?\n/);
  const startComments: string[] = [];
  const globalChunks: string[] = [];

  for (const line of lines) {
    if (line.length < 73) continue;
    const section = line[72];
    const data = line.slice(0, 72);
    if (section === "S") {
      const trimmed = data.trimEnd();
      if (trimmed.length > 0) startComments.push(trimmed);
    } else if (section === "G") {
      globalChunks.push(data);
    } else if (section === "D" || section === "P" || section === "T") {
      break;
    }
  }

  if (startComments.length === 0 && globalChunks.length === 0) return null;

  const fields = globalChunks.length > 0 ? parseIgesGlobalFields(globalChunks.join("")) : [];
  const field = (oneBased: number) => {
    const val = fields[oneBased - 1]?.trim();
    return val && val.length > 0 ? val : undefined;
  };
  const unitsFlagRaw = field(14);
  const unitsFlag = unitsFlagRaw && /^\d+$/.test(unitsFlagRaw) ? Number.parseInt(unitsFlagRaw, 10) : undefined;
  const units = field(15) ?? (unitsFlag !== undefined ? IGES_UNITS[unitsFlag] : undefined);

  return {
    format: "iges",
    startComments,
    productIdSender: field(3),
    fileName: field(4),
    nativeSystemId: field(5),
    preprocessorVersion: field(6),
    unitsFlag,
    units,
    timeStamp: field(18),
    author: field(21),
    organization: field(22),
  };
}

function parseBrepHeader(bytes: Uint8Array): BrepHeaderInfo | null {
  const sample = new TextDecoder("utf-8", { fatal: false }).decode(
    bytes.subarray(0, Math.min(bytes.length, 64 * 1024)),
  );
  const lines = sample.split(/\r?\n/);
  let headerType: string | undefined;
  let version: string | undefined;
  const sections: Record<string, number> = {};

  for (let i = 0; i < Math.min(lines.length, 500); i += 1) {
    const line = lines[i]!.trim();
    if (!line) continue;
    if (!headerType) {
      if (line.startsWith("DBRep_DrawableShape")) {
        headerType = "DBRep_DrawableShape";
        continue;
      }
      if (line.startsWith("CASCADE Topology")) {
        headerType = "CASCADE Topology";
        const verMatch = /CASCADE Topology\s+([A-Za-z0-9._-]+)/.exec(line);
        if (verMatch) version = verMatch[1];
        continue;
      }
    } else if (!version && line.startsWith("CASCADE Topology")) {
      const verMatch = /CASCADE Topology\s+([A-Za-z0-9._-]+)/.exec(line);
      if (verMatch) version = verMatch[1];
      continue;
    }

    const secMatch = BREP_SECTION_RE.exec(line);
    if (secMatch) {
      const secName = secMatch[1]!;
      const secCount = Number.parseInt(secMatch[2]!, 10);
      if (!(secName in sections)) sections[secName] = secCount;
    }
  }

  if (!headerType) return null;
  return { format: "brep", headerType, version, sections };
}

export function parseCadExchangeHeader(format: CadFormat, bytes: Uint8Array): CadHeaderInfo | null {
  if (format === "step") return parseStepHeader(bytes);
  if (format === "iges") return parseIgesHeader(bytes);
  return parseBrepHeader(bytes);
}

import { AgentError, abortError, isViewerAbortError, type ExtractContext } from "@anyfile/viewer-protocol";

import { isIfcHeader } from "./probe";

const MAX_EXTRACT_BYTES = 128 * 1024 * 1024;
const MAX_NAMED_ELEMENTS = 5_000;
const MAX_STORED_INSTANCES_PER_TYPE = 500;
const CHUNK_BYTES = 512 * 1024;
const HEADER_PROBE_BYTES = 65_536;
const MAX_STATEMENT_CAPTURE_CHARS = 64 * 1024;

export interface IfcHeaderInfo {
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

export interface IfcNamedElement {
  readonly id: number;
  readonly type: string;
  readonly globalId: string;
  readonly name: string;
}

export interface ParsedIfcMetadata {
  readonly header: IfcHeaderInfo;
  readonly projectName?: string;
  readonly totalEntities: number;
  readonly entityCounts: ReadonlyMap<string, number>;
  readonly namedElements: readonly IfcNamedElement[];
  readonly matchedInstances: readonly string[];
}

export interface ScanOptions {
  readonly headerOnly?: boolean;
  readonly collectCounts?: boolean;
  readonly collectNamedElements?: boolean;
  readonly targetEntityType?: string;
}

interface MutableHeader {
  description: string[];
  implementationLevel: string;
  name: string;
  timeStamp: string;
  author: string[];
  organization: string[];
  preprocessorVersion: string;
  originatingSystem: string;
  authorization: string;
  schemas: string[];
}

function decodeStepString(raw: string): string {
  if (!raw.includes("'") && !raw.includes("\\X")) return raw;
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

function splitStepArgs(argsText: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let inString = false;
  let start = 0;
  for (let i = 0; i < argsText.length; i += 1) {
    const ch = argsText.charCodeAt(i);
    if (inString) {
      if (ch === 39) {
        if (argsText.charCodeAt(i + 1) === 39) i += 1;
        else inString = false;
      }
      continue;
    }
    if (ch === 39) inString = true;
    else if (ch === 40) depth += 1;
    else if (ch === 41) depth -= 1;
    else if (ch === 44 && depth === 0) {
      args.push(argsText.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = argsText.slice(start).trim();
  if (tail.length > 0 || args.length > 0) args.push(tail);
  return args;
}

/** Fast path for IfcRoot entities: extracts only the first 3 args (GlobalId, OwnerHistory, Name). */
function extractFirstThreeStepArgs(argsText: string): [string, string, string] | null {
  let i = 0;
  const len = argsText.length;
  while (i < len && argsText.charCodeAt(i) <= 32) i += 1;
  if (i >= len || argsText.charCodeAt(i) !== 39) return null;

  let depth = 0;
  let inString = false;
  let start = i;
  let arg0 = "";
  let arg1 = "";
  let argIndex = 0;

  for (; i < len; i += 1) {
    const ch = argsText.charCodeAt(i);
    if (inString) {
      if (ch === 39) {
        if (argsText.charCodeAt(i + 1) === 39) i += 1;
        else inString = false;
      }
      continue;
    }
    if (ch === 39) inString = true;
    else if (ch === 40) depth += 1;
    else if (ch === 41) depth -= 1;
    else if (ch === 44 && depth === 0) {
      const value = argsText.slice(start, i).trim();
      if (argIndex === 0) arg0 = value;
      else if (argIndex === 1) arg1 = value;
      else return [arg0, arg1, value];
      argIndex += 1;
      start = i + 1;
    }
  }
  return argIndex === 2 ? [arg0, arg1, argsText.slice(start).trim()] : null;
}

function parseStepScalarString(token: string | undefined): string {
  if (!token) return "";
  const trimmed = token.trim();
  if (trimmed.length >= 2 && trimmed.charCodeAt(0) === 39 && trimmed.charCodeAt(trimmed.length - 1) === 39) {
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
  return inner ? splitStepArgs(inner).map(parseStepScalarString).filter(Boolean) : [];
}

function createEmptyHeader(): MutableHeader {
  return {
    description: [],
    implementationLevel: "",
    name: "",
    timeStamp: "",
    author: [],
    organization: [],
    preprocessorVersion: "",
    originatingSystem: "",
    authorization: "",
    schemas: [],
  };
}

function parseHeaderStatement(stmt: string, header: MutableHeader): void {
  const trimmed = stmt.trim();
  const paren = trimmed.indexOf("(");
  if (paren <= 0 || !trimmed.endsWith(")")) return;
  const callName = trimmed.slice(0, paren).trim().toUpperCase();
  const args = splitStepArgs(trimmed.slice(paren + 1, -1));

  if (callName === "FILE_DESCRIPTION") {
    header.description = parseStepStringList(args[0]);
    header.implementationLevel = parseStepScalarString(args[1]);
  } else if (callName === "FILE_NAME") {
    header.name = parseStepScalarString(args[0]);
    header.timeStamp = parseStepScalarString(args[1]);
    header.author = parseStepStringList(args[2]);
    header.organization = parseStepStringList(args[3]);
    header.preprocessorVersion = parseStepScalarString(args[4]);
    header.originatingSystem = parseStepScalarString(args[5]);
    header.authorization = parseStepScalarString(args[6]);
  } else if (callName === "FILE_SCHEMA") {
    header.schemas = parseStepStringList(args[0]);
  }
}

function isIdentChar(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 95;
}

function parseDataEntity(
  stmt: string,
  wasTruncated: boolean,
): { readonly id: number; readonly type: string; readonly rawArgs: string } | null {
  const len = stmt.length;
  let i = 0;
  while (i < len && stmt.charCodeAt(i) <= 32) i += 1;
  if (i >= len || stmt.charCodeAt(i) !== 35 /* '#' */) return null;
  i += 1;

  const idStart = i;
  while (i < len && stmt.charCodeAt(i) >= 48 && stmt.charCodeAt(i) <= 57) i += 1;
  if (i === idStart) return null;
  const id = Number(stmt.slice(idStart, i));

  while (i < len && stmt.charCodeAt(i) <= 32) i += 1;
  if (i >= len || stmt.charCodeAt(i) !== 61 /* '=' */) return null;
  i += 1;

  while (i < len && stmt.charCodeAt(i) <= 32) i += 1;
  const typeStart = i;
  while (i < len && isIdentChar(stmt.charCodeAt(i))) i += 1;
  if (i === typeStart) return null;
  const type = stmt.slice(typeStart, i).toUpperCase();

  while (i < len && stmt.charCodeAt(i) <= 32) i += 1;
  if (i >= len || stmt.charCodeAt(i) !== 40 /* '(' */) return null;
  const argsStart = i + 1;

  if (wasTruncated) return { id, type, rawArgs: stmt.slice(argsStart) };

  let end = len - 1;
  while (end >= argsStart && stmt.charCodeAt(end) <= 32) end -= 1;
  if (end < argsStart || stmt.charCodeAt(end) !== 41 /* ')' */) return null;
  return { id, type, rawArgs: stmt.slice(argsStart, end) };
}

function classifySectionKeyword(stmt: string): "header" | "data" | "endsec" | null {
  const trimmed = stmt.trim();
  if (trimmed.length === 0 || trimmed.charCodeAt(0) === 35 /* '#' */) return null;
  const upper = trimmed.toUpperCase();
  if (upper === "HEADER") return "header";
  if (upper === "ENDSEC") return "endsec";
  if (upper === "DATA" || /^DATA\s*\([\s\S]*\)$/.test(upper)) return "data";
  return null;
}

function assertValidIfcProbe(bytes: Uint8Array): void {
  const probeText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (!isIfcHeader(probeText)) {
    throw new AgentError("invalid-file", "The file is not a valid IFC (ISO-10303-21) document.", { pluginId: "ifc" });
  }
}

function mergeChunks(chunks: readonly Uint8Array[], totalBytes: number): Uint8Array {
  const merged = new Uint8Array(totalBytes);
  let pos = 0;
  for (const part of chunks) {
    merged.set(part, pos);
    pos += part.byteLength;
  }
  return merged;
}

/**
 * Streams an IFC STEP file in fixed-size chunks from `context.source`, avoiding
 * full-file decoding, comment-stripping string copies, and per-entity regex scans.
 */
export async function scanIfc(context: ExtractContext, options: ScanOptions): Promise<ParsedIfcMetadata> {
  if (context.signal.aborted) throw abortError();
  const totalSize = context.source.size;
  if (totalSize > MAX_EXTRACT_BYTES) {
    throw new AgentError("resource-limit", "IFC file exceeds the 128 MiB extraction limit.", { pluginId: "ifc" });
  }

  const header = createEmptyHeader();
  const entityCounts = new Map<string, number>();
  const namedElements: IfcNamedElement[] = [];
  const matchedInstances: string[] = [];
  let projectName: string | undefined;
  let totalEntities = 0;

  let section: "none" | "header" | "data" = "none";
  let stopEarly = false;

  const onStatement = (stmt: string, wasTruncated: boolean): boolean => {
    const keyword = classifySectionKeyword(stmt);
    if (keyword === "header") {
      section = "header";
      return true;
    }
    if (keyword === "data") {
      section = "data";
      return true;
    }
    if (keyword === "endsec") {
      const prev = section;
      section = "none";
      if (prev === "header" && options.headerOnly) {
        stopEarly = true;
        return false;
      }
      return true;
    }

    if (section === "header") {
      parseHeaderStatement(stmt, header);
      return true;
    }
    if (section !== "data") return true;

    const entity = parseDataEntity(stmt, wasTruncated);
    if (!entity) return true;

    totalEntities += 1;
    if (options.collectCounts) {
      entityCounts.set(entity.type, (entityCounts.get(entity.type) ?? 0) + 1);
    }

    if (options.targetEntityType && entity.type === options.targetEntityType) {
      if (matchedInstances.length < MAX_STORED_INSTANCES_PER_TYPE) {
        const compactArgs = entity.rawArgs.replace(/\s+/g, " ").trim();
        const preview = compactArgs.length > 200 ? `${compactArgs.slice(0, 197)}...` : compactArgs;
        matchedInstances.push(`#${entity.id}=${entity.type}(${preview});`);
      }
      if (
        !options.collectCounts &&
        !options.collectNamedElements &&
        matchedInstances.length >= MAX_STORED_INSTANCES_PER_TYPE
      ) {
        stopEarly = true;
        return false;
      }
    }

    if (
      options.collectNamedElements &&
      (namedElements.length < MAX_NAMED_ELEMENTS || (entity.type === "IFCPROJECT" && !projectName))
    ) {
      const firstThree = extractFirstThreeStepArgs(entity.rawArgs);
      if (firstThree) {
        const globalId = parseStepScalarString(firstThree[0]);
        if (globalId.length === 22) {
          const name = parseStepScalarString(firstThree[2]);
          if (name) {
            if (entity.type === "IFCPROJECT" && !projectName) projectName = name;
            if (namedElements.length < MAX_NAMED_ELEMENTS) {
              namedElements.push({ id: entity.id, type: entity.type, globalId, name });
            }
          }
        }
      }
    }

    return true;
  };

  let inString = false;
  let pendingQuoteInString = false;
  let inComment = false;
  let commentSawStar = false;
  let pendingSlash = false;
  const stmtParts: string[] = [];
  let stmtLen = 0;
  let stmtTruncated = false;

  const appendSlice = (chunk: string, start: number, end: number): void => {
    if (end <= start || stmtTruncated) return;
    const remaining = MAX_STATEMENT_CAPTURE_CHARS - stmtLen;
    if (remaining <= 0) {
      stmtTruncated = true;
      return;
    }
    const count = end - start;
    if (count <= remaining) {
      stmtParts.push(chunk.slice(start, end));
      stmtLen += count;
    } else {
      stmtParts.push(chunk.slice(start, start + remaining));
      stmtLen += remaining;
      stmtTruncated = true;
    }
  };

  const appendLiteral = (str: string): void => {
    if (stmtTruncated || str.length === 0) return;
    const remaining = MAX_STATEMENT_CAPTURE_CHARS - stmtLen;
    if (remaining <= 0) {
      stmtTruncated = true;
      return;
    }
    if (str.length <= remaining) {
      stmtParts.push(str);
      stmtLen += str.length;
    } else {
      stmtParts.push(str.slice(0, remaining));
      stmtLen += remaining;
      stmtTruncated = true;
    }
  };

  const processChunk = (chunk: string): void => {
    const len = chunk.length;
    let segStart = 0;

    for (let i = 0; i < len; i += 1) {
      const code = chunk.charCodeAt(i);

      if (inComment) {
        if (commentSawStar && code === 47) {
          inComment = false;
          commentSawStar = false;
          if (stmtLen > 0) appendLiteral(" ");
          segStart = i + 1;
        } else {
          commentSawStar = code === 42;
        }
        continue;
      }

      if (pendingQuoteInString) {
        pendingQuoteInString = false;
        if (code === 39) continue;
        inString = false;
      }

      if (inString) {
        if (code === 39) pendingQuoteInString = true;
        continue;
      }

      if (pendingSlash) {
        pendingSlash = false;
        if (code === 42) {
          inComment = true;
          commentSawStar = false;
          segStart = i + 1;
          continue;
        }
        appendLiteral("/");
        segStart = i;
      }

      if (code === 39) {
        inString = true;
        continue;
      }

      if (code === 47) {
        if (i + 1 < len) {
          if (chunk.charCodeAt(i + 1) === 42) {
            appendSlice(chunk, segStart, i);
            inComment = true;
            commentSawStar = false;
            i += 1;
            segStart = i + 1;
            continue;
          }
        } else {
          appendSlice(chunk, segStart, i);
          pendingSlash = true;
          segStart = len;
          continue;
        }
      }

      if (code === 59 /* ';' */) {
        let stmt: string;
        if (stmtParts.length === 0 && !stmtTruncated) {
          stmt = chunk.slice(segStart, i);
        } else {
          appendSlice(chunk, segStart, i);
          stmt = stmtParts.length === 1 ? stmtParts[0]! : stmtParts.join("");
        }
        const wasTruncated = stmtTruncated;
        stmtParts.length = 0;
        stmtLen = 0;
        stmtTruncated = false;
        segStart = i + 1;

        if (!onStatement(stmt, wasTruncated)) return;
      }
    }

    if (!inComment && segStart < len) {
      appendSlice(chunk, segStart, len);
    }
  };

  const decoder = new TextDecoder("utf-8", { fatal: false });
  const probeTarget = Math.min(HEADER_PROBE_BYTES, totalSize);
  let headerValidated = false;
  let probeChunks: Uint8Array[] | null = null;
  let probeBytesRead = 0;
  let offset = 0;

  while (offset < totalSize && !stopEarly) {
    if (context.signal.aborted) throw abortError();
    let bytes: Uint8Array;
    try {
      bytes = await context.source.read(offset, Math.min(CHUNK_BYTES, totalSize - offset), context.signal);
    } catch (error) {
      if (isViewerAbortError(error)) throw error;
      throw new AgentError("invalid-file", "Failed to read IFC file.", { pluginId: "ifc", cause: error });
    }
    if (context.signal.aborted) throw abortError();
    if (bytes.byteLength === 0) break;

    offset += bytes.byteLength;

    if (!headerValidated) {
      if (probeChunks === null && bytes.byteLength >= probeTarget) {
        assertValidIfcProbe(bytes.byteLength <= probeTarget ? bytes : bytes.subarray(0, probeTarget));
        headerValidated = true;
      } else {
        probeChunks ??= [];
        const take = Math.min(bytes.byteLength, probeTarget - probeBytesRead);
        probeChunks.push(take === bytes.byteLength ? bytes : bytes.subarray(0, take));
        probeBytesRead += take;
        if (probeBytesRead >= probeTarget || offset >= totalSize) {
          assertValidIfcProbe(mergeChunks(probeChunks, probeBytesRead));
          probeChunks = null;
          headerValidated = true;
        }
      }
    }

    const decoded = decoder.decode(bytes, { stream: offset < totalSize });
    if (decoded.length > 0) processChunk(decoded);
  }

  if (!headerValidated) {
    if (probeChunks && probeBytesRead > 0) {
      assertValidIfcProbe(mergeChunks(probeChunks, probeBytesRead));
    } else {
      throw new AgentError("invalid-file", "The file is not a valid IFC (ISO-10303-21) document.", { pluginId: "ifc" });
    }
  }

  if (!stopEarly) {
    const tail = decoder.decode();
    if (tail.length > 0) processChunk(tail);
  }

  return { header, projectName, totalEntities, entityCounts, namedElements, matchedInstances };
}

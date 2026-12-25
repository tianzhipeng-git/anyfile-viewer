import { AgentError, abortError, isViewerAbortError, type ExtractContext } from "@anyfile/viewer-protocol";

import { BimCollector } from "./bim-model";
import { isIfcHeader } from "./probe";
import {
  classifySectionKeyword,
  createStepStatementStream,
  extractFirstThreeStepArgs,
  parseDataEntity,
  parseStepScalarString,
  parseStepStringList,
  splitStepArgs,
} from "./step-values";
import type { IfcBimData } from "./types";

const MAX_EXTRACT_BYTES = 128 * 1024 * 1024;
const MAX_NAMED_ELEMENTS = 5_000;
const MAX_STORED_INSTANCES_PER_TYPE = 500;
const CHUNK_BYTES = 512 * 1024;
const HEADER_PROBE_BYTES = 65_536;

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
  readonly bim?: IfcBimData;
}

export interface ScanOptions {
  readonly headerOnly?: boolean;
  readonly collectCounts?: boolean;
  readonly collectNamedElements?: boolean;
  readonly collectBim?: boolean;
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
  const bimCollector = options.collectBim ? new BimCollector() : null;
  let projectName: string | undefined;
  let totalEntities = 0;

  let section: "none" | "header" | "data" = "none";
  let stopEarly = false;

  const processChunk = createStepStatementStream((stmt, wasTruncated) => {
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

    if (bimCollector) {
      bimCollector.visit(entity);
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
        !options.collectBim &&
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
  });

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

  return {
    header,
    projectName,
    totalEntities,
    entityCounts,
    namedElements,
    matchedInstances,
    ...(bimCollector ? { bim: bimCollector.finalize() } : {}),
  };
}

/** Synchronously extracts BIM spatial hierarchy & property sets from an in-memory IFC buffer. */
export function parseIfcBimFromBytes(bytes: Uint8Array): IfcBimData {
  const collector = new BimCollector();
  let section: "none" | "header" | "data" = "none";

  const processChunk = createStepStatementStream((stmt, wasTruncated) => {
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
      section = "none";
      return true;
    }
    if (section !== "data") return true;

    const entity = parseDataEntity(stmt, wasTruncated);
    if (entity) collector.visit(entity);
    return true;
  });

  const decoder = new TextDecoder("utf-8", { fatal: false });
  for (let offset = 0; offset < bytes.byteLength; offset += CHUNK_BYTES) {
    const end = Math.min(offset + CHUNK_BYTES, bytes.byteLength);
    const decoded = decoder.decode(bytes.subarray(offset, end), { stream: end < bytes.byteLength });
    if (decoded.length > 0) processChunk(decoded);
  }
  const tail = decoder.decode();
  if (tail.length > 0) processChunk(tail);

  return collector.finalize();
}

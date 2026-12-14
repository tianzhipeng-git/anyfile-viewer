import {
  AgentError,
  abortError,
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

import { loadFromSource } from "./load";
import { DecodeError, type DataValue } from "./values";

const PLUGIN_ID = "self-describing-binary";

function toJsonValue(value: DataValue): JsonValue {
  switch (value.kind) {
    case "null":
      return null;
    case "undefined":
      return "<undefined>";
    case "boolean":
    case "string":
      return value.value;
    case "float":
      return Number.isFinite(value.value) ? value.value : String(value.value);
    case "integer": {
      const n = Number(value.value);
      return Number.isSafeInteger(n) ? n : value.value.toString();
    }
    case "timestamp":
      return Number.isNaN(value.value.getTime()) ? "Invalid Date" : value.value.toISOString();
    case "bytes":
      return `<binary ${value.value.byteLength} bytes>`;
    case "array":
      return value.items.map(toJsonValue);
    case "map": {
      const out: Record<string, JsonValue> = {};
      for (const entry of value.entries) {
        const key = entry.key.kind === "string" ? entry.key.value : String(toJsonValue(entry.key));
        out[key] = toJsonValue(entry.value);
      }
      return out;
    }
  }
}

function mapError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  if (error instanceof DecodeError) {
    throw new AgentError(error.code === "resource-limit" ? "resource-limit" : "invalid-file", error.message, {
      pluginId: PLUGIN_ID,
      cause: error,
    });
  }
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "Failed to decode the document.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

async function load(context: ExtractContext) {
  if (context.signal.aborted) throw abortError();
  try {
    return await loadFromSource(context.source, context.signal);
  } catch (error) {
    mapError(error);
  }
}

const selfDescribingExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const { format, value } = await load(context);
    const targets: TargetEntry[] = [
      {
        id: "root",
        title: "Root",
        kind: "entry",
        size: value.kind === "map" ? value.entries.length : value.kind === "array" ? value.items.length : 1,
      },
    ];

    if (value.kind === "map") {
      const seen = new Set<string>();
      for (const entry of value.entries) {
        const key = entry.key.kind === "string" ? entry.key.value : String(toJsonValue(entry.key));
        if (seen.has(key)) continue;
        seen.add(key);
        targets.push({
          id: `key:${encodeURIComponent(key)}`,
          title: key,
          kind: entry.value.kind,
          ...(entry.value.kind === "map"
            ? { size: entry.value.entries.length }
            : entry.value.kind === "array"
              ? { size: entry.value.items.length }
              : entry.value.kind === "bytes"
                ? { size: entry.value.value.byteLength }
                : {}),
        });
      }
    }

    return {
      metadata: {
        format,
        rootKind: value.kind,
        sizeBytes: context.source.size,
        topLevelEntries: value.kind === "map" ? value.entries.length : value.kind === "array" ? value.items.length : 1,
      },
      targets,
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const { value } = await load(context);
    const target = params.target ?? "root";
    let selected: DataValue | undefined;
    if (target === "root") {
      selected = value;
    } else if (target.startsWith("key:") && value.kind === "map") {
      let key: string;
      try {
        key = decodeURIComponent(target.slice(4));
      } catch {
        throw new AgentError("target-not-found", `Malformed key target: "${target}".`, { pluginId: PLUGIN_ID });
      }
      selected = value.entries.find((entry) => (entry.key.kind === "string" ? entry.key.value : String(toJsonValue(entry.key))) === key)?.value;
    }

    if (!selected) {
      throw new AgentError("target-not-found", `Document target not found: "${target}".`, { pluginId: PLUGIN_ID });
    }

    const jsonText = JSON.stringify(toJsonValue(selected), null, 2);
    let lines = jsonText.split("\n");
    let filterApplied: boolean | undefined;
    if (params.filter && params.filter.trim().length > 0) {
      const needle = params.filter.toLowerCase();
      lines = lines.filter((line) => line.toLowerCase().includes(needle));
      filterApplied = true;
    }

    const page = paginateLines(lines, params.cursor, params.maxBytes, PLUGIN_ID);
    const isWholeJson = !page.truncated && !params.cursor && !filterApplied;

    return {
      content: page.content,
      contentType: isWholeJson ? "json" : "text",
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      truncated: page.truncated,
      ...(filterApplied !== undefined ? { filterApplied } : {}),
    };
  },
};

export default selfDescribingExtractor;

import {
  AgentError,
  HARD_READ_MAX_BYTES,
  ViewerError,
  abortError,
  isViewerAbortError,
  parsePositionCursor,
  renderMarkdownTablePage,
  truncateUtf8,
  type ExtractContext,
  type InspectPayload,
  type JsonValue,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import { decodeScalar, type DType, type ScalarDType, type StructuredField } from "./dtype";
import { readNpyDescriptor, type NpyDescriptor } from "./npy";
import { openNpzEntry, readNpzEntries, type NpzEntry } from "./npz";
import { FileByteSource, type ArrayByteSource } from "./source";

const PLUGIN_ID = "dev-array-viewer";
const MAX_TARGETS = 500;
const MAX_INSPECT_NPZ_DESCRIPTORS = 32;
const MAX_STATS_ELEMENTS = 4096;
const MAX_SLICE_ROWS = 512;
const MAX_SLICE_BYTES = 1024 * 1024;
const NPY_MAGIC = [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59] as const;

function mapError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  if (error instanceof ViewerError) {
    const code = error.code === "resource-limit" ? "resource-limit" : "invalid-file";
    throw new AgentError(code, error.message, { pluginId: PLUGIN_ID, cause: error });
  }
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "Failed to parse NumPy array.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

async function detectContainer(context: ExtractContext): Promise<"npy" | "npz"> {
  if (context.file.size === 0) {
    throw new AgentError("invalid-file", "Empty file is not a valid NumPy array.", { pluginId: PLUGIN_ID });
  }
  const head = await context.source.read(0, Math.min(6, context.source.size), context.signal);
  if (head.byteLength >= 6 && NPY_MAGIC.every((byte, index) => head[index] === byte)) return "npy";
  if (head.byteLength >= 2 && head[0] === 0x50 && head[1] === 0x4b) return "npz";
  const lower = context.file.name.toLowerCase();
  if (lower.endsWith(".npy")) return "npy";
  if (lower.endsWith(".npz")) return "npz";
  throw new AgentError("invalid-file", "File is not a valid NPY or NPZ archive.", { pluginId: PLUGIN_ID });
}

function numericSampleValue(bytes: Uint8Array, offset: number, dtype: ScalarDType): number | null {
  if (dtype.kind !== "i" && dtype.kind !== "u" && dtype.kind !== "f") return null;
  const text = decodeScalar(bytes, offset, dtype);
  const value = Number(text);
  return Number.isNaN(value) ? Number.NaN : value;
}

async function computeNumericStats(
  source: ArrayByteSource,
  descriptor: NpyDescriptor,
): Promise<Record<string, JsonValue> | null> {
  const { dtype } = descriptor;
  if (dtype.type !== "scalar" || (dtype.kind !== "i" && dtype.kind !== "u" && dtype.kind !== "f")) return null;
  if (descriptor.elementCount === 0) return { sampleCount: 0 };
  const sampleCount = Math.min(
    descriptor.elementCount,
    MAX_STATS_ELEMENTS,
    Math.max(1, Math.floor(MAX_SLICE_BYTES / dtype.itemSize)),
  );
  const bytes = await source.read(descriptor.dataOffset, sampleCount * dtype.itemSize);
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let sum = 0;
  let finiteCount = 0;
  let nanCount = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const val = numericSampleValue(bytes, i * dtype.itemSize, dtype);
    if (val === null) return null;
    if (Number.isNaN(val)) {
      nanCount += 1;
    } else if (Number.isFinite(val)) {
      if (val < min) min = val;
      if (val > max) max = val;
      sum += val;
      finiteCount += 1;
    }
  }
  return {
    sampleCount,
    sampledAll: sampleCount === descriptor.elementCount,
    finiteCount,
    nanCount,
    min: finiteCount > 0 ? min : null,
    max: finiteCount > 0 ? max : null,
    mean: finiteCount > 0 ? sum / finiteCount : null,
  };
}

function coordinates(index: number, dimensions: readonly number[], fortran: boolean): string {
  if (dimensions.length === 0) return "()";
  const result = new Array<number>(dimensions.length);
  let remaining = index;
  if (fortran) {
    for (let axis = 0; axis < dimensions.length; axis += 1) {
      result[axis] = remaining % dimensions[axis];
      remaining = Math.floor(remaining / dimensions[axis]);
    }
  } else {
    for (let axis = dimensions.length - 1; axis >= 0; axis -= 1) {
      result[axis] = remaining % dimensions[axis];
      remaining = Math.floor(remaining / dimensions[axis]);
    }
  }
  return `(${result.join(", ")})`;
}

function decodeField(bytes: Uint8Array, offset: number, field: StructuredField): string {
  const count = field.shape.reduce((value, dimension) => value * dimension, 1);
  if (field.dtype.type === "structured") return "[nested structure]";
  if (count === 1) return decodeScalar(bytes, offset, field.dtype);
  const values: string[] = [];
  for (let index = 0; index < count; index += 1) {
    values.push(decodeScalar(bytes, offset + index * field.dtype.itemSize, field.dtype));
  }
  return `[${values.join(", ")}]`;
}

function descriptorSummary(descriptor: NpyDescriptor): Record<string, JsonValue> {
  return {
    version: descriptor.version,
    dtype: descriptor.dtype.source,
    shape: [...descriptor.shape],
    fortranOrder: descriptor.fortranOrder,
    elementCount: descriptor.elementCount,
    itemSize: descriptor.dtype.itemSize,
    objectArray: descriptor.dtype.object,
  };
}

function resolveNpzEntry(entries: readonly NpzEntry[], target: string | undefined): NpzEntry {
  if (entries.length === 0) {
    throw new AgentError("invalid-file", "NPZ archive contains no .npy entries.", { pluginId: PLUGIN_ID });
  }
  if (target === undefined) return entries[0];
  if (!target.startsWith("array:")) {
    throw new AgentError("target-not-found", `Unknown array target: "${target}".`, { pluginId: PLUGIN_ID });
  }
  const rest = target.slice("array:".length);
  const direct = entries.find((entry) => entry.name === rest);
  if (direct) return direct;
  try {
    const decoded = decodeURIComponent(rest);
    const matched = entries.find((entry) => entry.name === decoded);
    if (matched) return matched;
  } catch {
    throw new AgentError("target-not-found", `Malformed array target: "${target}".`, { pluginId: PLUGIN_ID });
  }
  if (/^\d+$/.test(rest)) {
    const index = Number(rest);
    if (index >= 0 && index < entries.length) return entries[index];
  }
  throw new AgentError("target-not-found", `Array entry not found: "${target}".`, { pluginId: PLUGIN_ID });
}

async function readDescriptorSlice(
  source: ArrayByteSource,
  descriptor: NpyDescriptor,
  params: ReadParams,
  maxBytes: number,
): Promise<ReadResult> {
  const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
  const needle = params.filter?.trim().toLowerCase();
  const filterApplied = needle ? true : undefined;

  if (descriptor.dtype.object) {
    if (start > 0) {
      throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
    }
    const text = `Python object array (dtype \`${descriptor.dtype.source}\`, shape \`[${descriptor.shape.join(", ")}]\`, ${descriptor.elementCount} elements) is not deserialized for safety.`;
    const out = truncateUtf8(text, maxBytes);
    return {
      content: out.text,
      contentType: "markdown",
      truncated: out.truncated,
      ...(filterApplied !== undefined ? { filterApplied } : {}),
    };
  }

  if (start > descriptor.elementCount) {
    throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
  }

  if (descriptor.elementCount === 0) {
    const out = truncateUtf8(`Empty array (dtype \`${descriptor.dtype.source}\`, shape \`[${descriptor.shape.join(", ")}]\`).`, maxBytes);
    return {
      content: out.text,
      contentType: "markdown",
      truncated: out.truncated,
      ...(filterApplied !== undefined ? { filterApplied } : {}),
    };
  }

  const maxRowsByBytes = Math.max(1, Math.floor(MAX_SLICE_BYTES / descriptor.dtype.itemSize));
  const windowSize = Math.min(descriptor.elementCount - start, MAX_SLICE_ROWS, maxRowsByBytes);
  const bytes = windowSize > 0
    ? await source.read(descriptor.dataOffset + start * descriptor.dtype.itemSize, windowSize * descriptor.dtype.itemSize)
    : new Uint8Array();

  const dtype: DType = descriptor.dtype;
  const columns = dtype.type === "structured"
    ? ["Index", ...dtype.fields.map((field) => field.name)]
    : ["Index", "Value"];

  function* rowGenerator(): Generator<readonly string[] | null> {
    for (let i = 0; i < windowSize; i += 1) {
      const offset = i * dtype.itemSize;
      const row = [coordinates(start + i, descriptor.shape, descriptor.fortranOrder)];
      if (dtype.type === "structured") {
        for (const field of dtype.fields) row.push(decodeField(bytes, offset + field.offset, field));
      } else {
        row.push(decodeScalar(bytes, offset, dtype));
      }
      if (needle && !row.some((cell) => cell.toLowerCase().includes(needle))) {
        yield null;
      } else {
        yield row;
      }
    }
  }

  const result = renderMarkdownTablePage({
    columns,
    rows: rowGenerator(),
    start,
    maxBytes,
    cursorPrefix: "row:",
    hasMoreAfter: () => start + windowSize < descriptor.elementCount,
  });

  return {
    ...result,
    ...(filterApplied !== undefined ? { filterApplied } : {}),
  };
}

const devArrayExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    if (context.signal.aborted) throw abortError();
    try {
      const container = await detectContainer(context);
      if (container === "npy") {
        const source = new FileByteSource(context.file, context.signal);
        const descriptor = await readNpyDescriptor(source);
        const stats = await computeNumericStats(source, descriptor);
        return {
          metadata: {
            container: "npy",
            sizeBytes: context.source.size,
            ...descriptorSummary(descriptor),
            ...(stats ? { stats } : {}),
          },
          targets: [
            {
              id: "array:0",
              title: context.source.name,
              kind: "array",
              size: descriptor.elementCount,
            },
          ],
        };
      }

      const entries = await readNpzEntries(context.file, context.signal);
      if (entries.length === 0) {
        throw new AgentError("invalid-file", "NPZ archive contains no .npy entries.", { pluginId: PLUGIN_ID });
      }
      const previews: Record<string, JsonValue> = {};
      const inspectCount = Math.min(entries.length, MAX_INSPECT_NPZ_DESCRIPTORS);
      for (let i = 0; i < inspectCount; i += 1) {
        if (context.signal.aborted) throw abortError();
        const entry = entries[i];
        const entrySource = await openNpzEntry(context.file, entry, context.signal);
        try {
          const desc = await readNpyDescriptor(entrySource);
          previews[entry.name] = descriptorSummary(desc);
        } finally {
          await entrySource.dispose?.();
        }
      }

      const targetsTruncated = entries.length > MAX_TARGETS;
      const targets: TargetEntry[] = entries.slice(0, MAX_TARGETS).map((entry) => ({
        id: `array:${encodeURIComponent(entry.name)}`,
        title: entry.name,
        kind: "array",
        size: entry.uncompressedSize,
      }));

      return {
        metadata: {
          container: "npz",
          sizeBytes: context.source.size,
          arrayCount: entries.length,
          arrays: previews,
        },
        targets,
        ...(targetsTruncated ? { targetsTruncated: true } : {}),
      };
    } catch (error) {
      mapError(error);
    }
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    if (context.signal.aborted) throw abortError();
    const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
    try {
      const container = await detectContainer(context);
      if (container === "npy") {
        const target = params.target ?? "array:0";
        if (target !== "array:0") {
          throw new AgentError("target-not-found", `Array target not found: "${target}".`, { pluginId: PLUGIN_ID });
        }
        const source = new FileByteSource(context.file, context.signal);
        const descriptor = await readNpyDescriptor(source);
        return await readDescriptorSlice(source, descriptor, params, maxBytes);
      }

      const entries = await readNpzEntries(context.file, context.signal);
      const entry = resolveNpzEntry(entries, params.target);
      const entrySource = await openNpzEntry(context.file, entry, context.signal);
      try {
        const descriptor = await readNpyDescriptor(entrySource);
        return await readDescriptorSlice(entrySource, descriptor, params, maxBytes);
      } finally {
        await entrySource.dispose?.();
      }
    } catch (error) {
      mapError(error);
    }
  },
};

export default devArrayExtractor;

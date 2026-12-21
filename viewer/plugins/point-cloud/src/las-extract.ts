import { importRuntime } from "@anyfile/runtime-assets";
import { AgentError, abortError, type ExtractContext } from "@anyfile/viewer-protocol";
import { lasHeader, lasRgbOffset } from "./las";
import { PointSampler, type PointSampleRecord } from "./sampler";
import type { Bounds3D, PointFieldInfo } from "./text-parse";

const PLUGIN_ID = "point-cloud";
const MAX_LAZ_DECODE_BYTES = 128 * 1024 * 1024;
const MAX_VLRS = 256;
export const SAMPLE_ROWS = 100;
const MAX_SAMPLE_SCAN = 200_000;
const LAS_CHUNK_POINTS = 4096;

export interface LasVlrRecord {
  userId: string;
  recordId: number;
  recordLengthAfterHeader: number;
  description: string;
}

export interface LasHeaderDetails {
  version: string;
  versionMajor: number;
  versionMinor: number;
  fileSourceId: number;
  systemId: string;
  generatingSoftware: string;
  creationDay: number;
  creationYear: number;
  headerSize: number;
  offsetToPointData: number;
  vlrCount: number;
  pointFormat: number;
  compressed: boolean;
  pointRecordLength: number;
  pointCount: number;
  scales: [number, number, number];
  offsets: [number, number, number];
  bounds: Bounds3D | null;
}

export interface LasAnalysis {
  kind: "las";
  format: "las" | "laz";
  header: LasHeaderDetails;
  vlrs: LasVlrRecord[];
  fields: PointFieldInfo[];
}

interface LazRuntime {
  HEAPU8: Uint8Array;
  _malloc(size: number): number;
  _free(pointer: number): void;
  LASZip: new () => {
    open(pointer: number, length: number): void;
    getCount(): number;
    getPointLength(): number;
    getPointFormat(): number;
    getPoint(pointer: number): void;
    delete(): void;
  };
}

function readAscii(bytes: Uint8Array, start: number, length: number): string {
  const end = Math.min(bytes.byteLength, start + length);
  let actualEnd = start;
  while (actualEnd < end && bytes[actualEnd] !== 0) actualEnd++;
  return new TextDecoder("latin1").decode(bytes.subarray(start, actualEnd)).trim();
}

export function parseLasHeaderDetails(bytes: Uint8Array, fileSize: number, expectCompressed: boolean): LasHeaderDetails {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const validated = lasHeader(buf, fileSize, expectCompressed);
  const view = new DataView(buf);
  const versionMajor = view.getUint8(24);
  const versionMinor = view.getUint8(25);
  const maxX = view.getFloat64(179, true);
  const minX = view.getFloat64(187, true);
  const maxY = view.getFloat64(195, true);
  const minY = view.getFloat64(203, true);
  const maxZ = view.getFloat64(211, true);
  const minZ = view.getFloat64(219, true);
  const finiteBounds = [minX, maxX, minY, maxY, minZ, maxZ].every(Number.isFinite) && minX <= maxX && minY <= maxY && minZ <= maxZ;

  return {
    version: `${versionMajor}.${versionMinor}`,
    versionMajor,
    versionMinor,
    fileSourceId: view.getUint16(4, true),
    systemId: readAscii(bytes, 26, 32),
    generatingSoftware: readAscii(bytes, 58, 32),
    creationDay: view.getUint16(90, true),
    creationYear: view.getUint16(92, true),
    headerSize: view.getUint16(94, true),
    offsetToPointData: view.getUint32(96, true),
    vlrCount: view.getUint32(100, true),
    pointFormat: validated.format,
    compressed: expectCompressed,
    pointRecordLength: validated.length,
    pointCount: validated.count,
    scales: [validated.scales[0], validated.scales[1], validated.scales[2]],
    offsets: [validated.offsets[0], validated.offsets[1], validated.offsets[2]],
    bounds: finiteBounds
      ? {
          min: [minX, minY, minZ],
          max: [maxX, maxY, maxZ],
          size: [maxX - minX, maxY - minY, maxZ - minZ],
        }
      : null,
  };
}

export function parseLasVlrs(vlrRegion: Uint8Array, vlrCount: number): LasVlrRecord[] {
  const records: LasVlrRecord[] = [];
  const limit = Math.min(vlrCount, MAX_VLRS);
  let pos = 0;
  const view = new DataView(vlrRegion.buffer, vlrRegion.byteOffset, vlrRegion.byteLength);
  for (let i = 0; i < limit; i++) {
    if (pos + 54 > vlrRegion.byteLength) break;
    const userId = readAscii(vlrRegion, pos + 2, 16);
    const recordId = view.getUint16(pos + 18, true);
    const recordLengthAfterHeader = view.getUint16(pos + 20, true);
    const description = readAscii(vlrRegion, pos + 22, 32);
    const nextPos = pos + 54 + recordLengthAfterHeader;
    if (nextPos > vlrRegion.byteLength) break;
    records.push({ userId, recordId, recordLengthAfterHeader, description });
    pos = nextPos;
  }
  return records;
}

function lasFieldsForFormat(pointFormat: number): PointFieldInfo[] {
  const fields: PointFieldInfo[] = [
    { name: "X", type: "int32 (scaled)", size: 4 },
    { name: "Y", type: "int32 (scaled)", size: 4 },
    { name: "Z", type: "int32 (scaled)", size: 4 },
    { name: "Intensity", type: "uint16", size: 2 },
    { name: "Return/Flags", type: pointFormat >= 6 ? "uint16" : "uint8", size: pointFormat >= 6 ? 2 : 1 },
    { name: "Classification", type: "uint8", size: 1 },
    { name: "Scan Angle", type: pointFormat >= 6 ? "int16" : "int8", size: pointFormat >= 6 ? 2 : 1 },
    { name: "User Data", type: "uint8", size: 1 },
    { name: "Point Source ID", type: "uint16", size: 2 },
  ];
  if ([1, 3, 4, 5, 6, 7, 8, 9, 10].includes(pointFormat)) {
    fields.push({ name: "GPS Time", type: "float64", size: 8 });
  }
  if ([2, 3, 5, 7, 8, 10].includes(pointFormat)) {
    fields.push(
      { name: "Red", type: "uint16", size: 2 },
      { name: "Green", type: "uint16", size: 2 },
      { name: "Blue", type: "uint16", size: 2 },
    );
  }
  if (pointFormat === 8 || pointFormat === 10) {
    fields.push({ name: "NIR", type: "uint16", size: 2 });
  }
  if ([4, 5, 9, 10].includes(pointFormat)) {
    fields.push({ name: "Wave Packet Descriptor", type: "bytes", size: 29 });
  }
  return fields;
}

export async function analyzeLasOrLaz(context: ExtractContext, format: "las" | "laz"): Promise<LasAnalysis> {
  const headBytes = await context.source.read(0, Math.min(375, context.source.size), context.signal);
  const header = parseLasHeaderDetails(headBytes, context.source.size, format === "laz");

  let vlrs: LasVlrRecord[] = [];
  const vlrRegionSize = header.offsetToPointData - header.headerSize;
  if (header.vlrCount > 0 && vlrRegionSize >= 54) {
    const readLen = Math.min(vlrRegionSize, 1024 * 1024);
    const vlrBytes = await context.source.read(header.headerSize, readLen, context.signal);
    vlrs = parseLasVlrs(vlrBytes, header.vlrCount);
  }

  return { kind: "las", format, header, vlrs, fields: lasFieldsForFormat(header.pointFormat) };
}

export async function sampleLasPoints(
  context: ExtractContext,
  header: LasHeaderDetails,
): Promise<PointSampleRecord[]> {
  const [sx, sy, sz] = header.scales;
  const [ox, oy, oz] = header.offsets;
  const rgbOff = lasRgbOffset(header.pointFormat, header.pointRecordLength);
  const sampler = new PointSampler(SAMPLE_ROWS);

  if (header.pointCount <= MAX_SAMPLE_SCAN) {
    for (let start = 0; start < header.pointCount; start += LAS_CHUNK_POINTS) {
      if (context.signal.aborted) throw abortError();
      const count = Math.min(LAS_CHUNK_POINTS, header.pointCount - start);
      const byteStart = header.offsetToPointData + start * header.pointRecordLength;
      const chunk = await context.source.read(byteStart, count * header.pointRecordLength, context.signal);
      const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      for (let i = 0; i < count; i++) {
        const off = i * header.pointRecordLength;
        const intensity = view.getUint16(off + 12, true);
        const rgb: [number, number, number] | undefined = rgbOff >= 0
          ? [view.getUint16(off + rgbOff, true), view.getUint16(off + rgbOff + 2, true), view.getUint16(off + rgbOff + 4, true)]
          : undefined;
        sampler.add(
          view.getInt32(off, true) * sx + ox,
          view.getInt32(off + 4, true) * sy + oy,
          view.getInt32(off + 8, true) * sz + oz,
          rgb,
          intensity,
        );
      }
    }
    return sampler.sampleRecords();
  }

  const step = Math.max(1, Math.floor(header.pointCount / SAMPLE_ROWS));
  for (let i = 0; i < SAMPLE_ROWS; i++) {
    if (context.signal.aborted) throw abortError();
    const idx = Math.min(header.pointCount - 1, i * step);
    const byteStart = header.offsetToPointData + idx * header.pointRecordLength;
    const chunk = await context.source.read(byteStart, header.pointRecordLength, context.signal);
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    const intensity = view.getUint16(12, true);
    const rgb: [number, number, number] | undefined = rgbOff >= 0
      ? [view.getUint16(rgbOff, true), view.getUint16(rgbOff + 2, true), view.getUint16(rgbOff + 4, true)]
      : undefined;
    sampler.add(
      view.getInt32(0, true) * sx + ox,
      view.getInt32(4, true) * sy + oy,
      view.getInt32(8, true) * sz + oz,
      rgb,
      intensity,
    );
  }
  return sampler.sampleRecords();
}

export async function sampleLazPoints(
  context: ExtractContext,
  header: LasHeaderDetails,
): Promise<PointSampleRecord[]> {
  if (context.source.size > MAX_LAZ_DECODE_BYTES) {
    throw new AgentError("resource-limit", "LAZ file exceeds the 128 MiB decode limit for point sampling.", {
      pluginId: PLUGIN_ID,
    });
  }
  let jsUrl: string;
  let wasmBinary: Uint8Array;
  try {
    jsUrl = await context.vendor.url("laz-perf/0.0.7-anyfile.1/laz-perf.js");
    wasmBinary = await context.vendor.bytes("laz-perf/0.0.7-anyfile.1/laz-perf.wasm");
  } catch (error) {
    throw new AgentError("runtime-unavailable", "LAZ WASM decoder assets are unavailable.", {
      pluginId: PLUGIN_ID,
      cause: error,
    });
  }
  if (!jsUrl || wasmBinary.byteLength === 0) {
    throw new AgentError("runtime-unavailable", "LAZ WASM decoder assets are unavailable.", {
      pluginId: PLUGIN_ID,
    });
  }

  const hadSelf = "self" in globalThis;
  const prevSelf = (globalThis as Record<string, unknown>).self;
  (globalThis as Record<string, unknown>).self = { location: { href: jsUrl } };
  let runtime: LazRuntime;
  try {
    const mod = await importRuntime<{
      default(opts: { wasmBinary: Uint8Array; print(): void; printErr(): void }): Promise<LazRuntime>;
    }>(jsUrl);
    runtime = await mod.default({ wasmBinary, print() {}, printErr() {} });
  } catch (error) {
    throw new AgentError("runtime-unavailable", "Failed to initialize LAZ WASM decoder.", {
      pluginId: PLUGIN_ID,
      cause: error,
    });
  } finally {
    if (hadSelf) (globalThis as Record<string, unknown>).self = prevSelf;
    else delete (globalThis as Record<string, unknown>).self;
  }

  const bytes = await context.source.read(0, context.source.size, context.signal);
  let srcPtr = 0;
  let ptPtr = 0;
  const reader = new runtime.LASZip();
  try {
    srcPtr = runtime._malloc(bytes.byteLength);
    ptPtr = runtime._malloc(header.pointRecordLength);
    if (!srcPtr || !ptPtr) throw new RangeError("LAZ allocation failed");
    runtime.HEAPU8.set(bytes, srcPtr);
    reader.open(srcPtr, bytes.byteLength);
    if (
      reader.getCount() !== header.pointCount ||
      reader.getPointLength() !== header.pointRecordLength ||
      reader.getPointFormat() !== header.pointFormat
    ) {
      throw new Error("Inconsistent LAZ metadata");
    }
    const [sx, sy, sz] = header.scales;
    const [ox, oy, oz] = header.offsets;
    const rgbOff = lasRgbOffset(header.pointFormat, header.pointRecordLength);
    const sampler = new PointSampler(SAMPLE_ROWS);
    const limit = Math.min(header.pointCount, MAX_SAMPLE_SCAN);
    for (let i = 0; i < limit; i++) {
      if ((i & 4095) === 0 && context.signal.aborted) throw abortError();
      reader.getPoint(ptPtr);
      const view = new DataView(runtime.HEAPU8.buffer, ptPtr, header.pointRecordLength);
      const intensity = view.getUint16(12, true);
      const rgb: [number, number, number] | undefined = rgbOff >= 0
        ? [view.getUint16(rgbOff, true), view.getUint16(rgbOff + 2, true), view.getUint16(rgbOff + 4, true)]
        : undefined;
      sampler.add(
        view.getInt32(0, true) * sx + ox,
        view.getInt32(4, true) * sy + oy,
        view.getInt32(8, true) * sz + oz,
        rgb,
        intensity,
      );
    }
    return sampler.sampleRecords();
  } finally {
    reader.delete();
    if (ptPtr) runtime._free(ptPtr);
    if (srcPtr) runtime._free(srcPtr);
  }
}

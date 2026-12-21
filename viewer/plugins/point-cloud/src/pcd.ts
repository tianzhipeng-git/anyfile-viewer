import { abortError } from "@anyfile/viewer-protocol";
import { PointSampler, type PointSampleRecord } from "./sampler";

export type PcdDataFormat = "ascii" | "binary" | "binary_compressed";

export interface PcdFieldLayout {
  name: string;
  size: number;
  type: "I" | "U" | "F";
  count: number;
  offset: number;
}

export interface PcdHeader {
  version?: string;
  fields: string[];
  sizes: number[];
  types: string[];
  counts: number[];
  width?: number;
  height?: number;
  viewpoint?: string;
  expectedPoints?: number;
  dataFormat: PcdDataFormat;
  dataOffset: number;
  pointStride: number;
  layouts: PcdFieldLayout[];
  xIndex: number;
  yIndex: number;
  zIndex: number;
  rgbIndex: number;
  rIndex: number;
  gIndex: number;
  bIndex: number;
  intensityIndex: number;
}

export interface SliceReader {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export interface ParsedPcdResult {
  header: PcdHeader;
  pointCount: number;
  bounds: {
    min: [number, number, number];
    max: [number, number, number];
    size: [number, number, number];
  };
  samplePoints: PointSampleRecord[];
  hasColor: boolean;
  hasIntensity: boolean;
}

export const MAX_PCD_HEADER_BYTES = 65_536;
const MAX_PCD_HEADER_LINES = 128;
const MAX_LINE_LENGTH = 65_536;
const MAX_POINT_STRIDE = 4096;
const MAX_FIELD_COUNT = 64;
export const MAX_PCD_COMPRESSED_BYTES = 128 * 1024 * 1024;
export const MAX_PCD_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
const BINARY_CHUNK_POINTS = 4096;
const ASCII_CHUNK_BYTES = 256 * 1024;

const f32Scratch = new Float32Array(1);
const u32Scratch = new Uint32Array(f32Scratch.buffer);

function findFieldIndex(lowerFields: string[], ...candidates: string[]): number {
  for (const name of candidates) {
    const idx = lowerFields.indexOf(name);
    if (idx >= 0) return idx;
  }
  return -1;
}

export function parsePcdHeader(bytes: Uint8Array): PcdHeader {
  const limit = Math.min(bytes.byteLength, MAX_PCD_HEADER_BYTES);
  const decoder = new TextDecoder("ascii");
  let pos = 0;
  let headerLines = 0;

  let version: string | undefined;
  let fields: string[] = [];
  let sizes: number[] = [];
  let types: string[] = [];
  let counts: number[] = [];
  let width: number | undefined;
  let height: number | undefined;
  let viewpoint: string | undefined;
  let expectedPoints: number | undefined;
  let dataFormat: PcdDataFormat | undefined;
  let dataOffset = -1;

  while (pos < limit) {
    let nl = pos;
    while (nl < limit && bytes[nl] !== 0x0a) nl++;
    const lineEnd = nl > pos && bytes[nl - 1] === 0x0d ? nl - 1 : nl;
    const rawLine = decoder.decode(bytes.subarray(pos, lineEnd)).trim();
    pos = nl < limit ? nl + 1 : limit;

    if (!rawLine || rawLine.startsWith("#")) continue;
    if (++headerLines > MAX_PCD_HEADER_LINES) throw new Error("PCD header limit");

    const tokens = rawLine.split(/\s+/);
    const key = tokens.shift()?.toUpperCase();
    if (key === "VERSION") version = tokens.join(" ");
    else if (key === "FIELDS" || key === "FIELD") fields = tokens;
    else if (key === "SIZE") sizes = tokens.map(Number);
    else if (key === "TYPE") types = tokens.map((t) => t.toUpperCase());
    else if (key === "COUNT") counts = tokens.map(Number);
    else if (key === "WIDTH") {
      const w = Number(tokens[0]);
      if (!Number.isSafeInteger(w) || w < 0) throw new Error("Invalid PCD width");
      width = w;
    } else if (key === "HEIGHT") {
      const h = Number(tokens[0]);
      if (!Number.isSafeInteger(h) || h < 0) throw new Error("Invalid PCD height");
      height = h;
    } else if (key === "VIEWPOINT") {
      viewpoint = tokens.join(" ");
    } else if (key === "POINTS") {
      const p = Number(tokens[0]);
      if (!Number.isSafeInteger(p) || p < 0) throw new Error("Invalid point count");
      expectedPoints = p;
    } else if (key === "DATA") {
      const fmt = tokens[0]?.toLowerCase();
      if (fmt !== "ascii" && fmt !== "binary" && fmt !== "binary_compressed") {
        throw new Error("Unsupported PCD encoding");
      }
      dataFormat = fmt;
      dataOffset = pos;
      break;
    }
  }

  if (!dataFormat || dataOffset < 0) throw new Error("Missing PCD DATA header");
  if (fields.length === 0) throw new Error("Missing PCD FIELDS header");

  const lowerFields = fields.map((f) => f.toLowerCase());
  const xIndex = findFieldIndex(lowerFields, "x");
  const yIndex = findFieldIndex(lowerFields, "y");
  const zIndex = findFieldIndex(lowerFields, "z");
  if (xIndex < 0 || yIndex < 0 || zIndex < 0) throw new Error("PCD missing x/y/z fields");

  if (counts.length === 0) {
    counts = fields.map(() => 1);
  } else if (counts.length !== fields.length || counts.some((c) => !Number.isSafeInteger(c) || c < 1 || c > MAX_FIELD_COUNT)) {
    throw new Error("Invalid PCD COUNT header");
  }

  if (counts[xIndex] !== 1 || counts[yIndex] !== 1 || counts[zIndex] !== 1) {
    throw new Error("PCD coordinate fields must be scalar");
  }

  if (expectedPoints === undefined && width !== undefined) {
    const h = height ?? 1;
    if (!Number.isSafeInteger(width * h)) throw new Error("Invalid PCD dimensions");
    expectedPoints = width * h;
  }

  const layouts: PcdFieldLayout[] = [];
  let pointStride = 0;

  if (dataFormat === "binary" || dataFormat === "binary_compressed") {
    if (sizes.length !== fields.length || types.length !== fields.length) {
      throw new Error("Binary PCD requires matching SIZE and TYPE headers");
    }
    for (let i = 0; i < fields.length; i++) {
      const size = sizes[i];
      const type = types[i];
      const count = counts[i];
      if (size !== 1 && size !== 2 && size !== 4 && size !== 8) throw new Error("Unsupported PCD field size");
      if (type !== "I" && type !== "U" && type !== "F") throw new Error("Unsupported PCD field type");
      if (type === "F" && size !== 4 && size !== 8) throw new Error("Invalid PCD float size");
      layouts.push({ name: fields[i], size, type, count, offset: pointStride });
      pointStride += size * count;
    }
    if (pointStride <= 0 || pointStride > MAX_POINT_STRIDE) throw new RangeError("PCD point stride budget");
    if (expectedPoints === undefined || expectedPoints <= 0) throw new Error("Binary PCD requires positive POINTS");
  } else {
    // ASCII: allow optional SIZE/TYPE, populate defaults for metadata
    for (let i = 0; i < fields.length; i++) {
      const size = Number.isFinite(sizes[i]) && sizes[i] > 0 ? sizes[i] : 4;
      const rawType = types[i];
      const type: "I" | "U" | "F" = rawType === "I" || rawType === "U" || rawType === "F" ? rawType : "F";
      layouts.push({ name: fields[i], size, type, count: counts[i], offset: pointStride });
      pointStride += size * counts[i];
    }
  }

  let rgbIndex = findFieldIndex(lowerFields, "rgb", "rgba");
  if (rgbIndex >= 0 && (counts[rgbIndex] !== 1 || (dataFormat !== "ascii" && layouts[rgbIndex].size !== 4))) {
    rgbIndex = -1;
  }

  let rIndex = -1;
  let gIndex = -1;
  let bIndex = -1;
  if (rgbIndex < 0) {
    rIndex = findFieldIndex(lowerFields, "r", "red");
    gIndex = findFieldIndex(lowerFields, "g", "green");
    bIndex = findFieldIndex(lowerFields, "b", "blue");
    if (rIndex < 0 || gIndex < 0 || bIndex < 0 || counts[rIndex] !== 1 || counts[gIndex] !== 1 || counts[bIndex] !== 1) {
      rIndex = -1;
      gIndex = -1;
      bIndex = -1;
    }
  }

  let intensityIndex = findFieldIndex(lowerFields, "intensity", "reflectance");
  if (intensityIndex >= 0 && counts[intensityIndex] !== 1) {
    intensityIndex = -1;
  }

  return {
    ...(version ? { version } : {}),
    fields,
    sizes,
    types,
    counts,
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(viewpoint ? { viewpoint } : {}),
    ...(expectedPoints !== undefined ? { expectedPoints } : {}),
    dataFormat,
    dataOffset,
    pointStride,
    layouts,
    xIndex,
    yIndex,
    zIndex,
    rgbIndex,
    rIndex,
    gIndex,
    bIndex,
    intensityIndex,
  };
}

/** LibLZF decompressor used by PCL `DATA binary_compressed`. */
export function decompressLzf(input: Uint8Array, expectedOutputSize: number): Uint8Array {
  if (expectedOutputSize < 0 || expectedOutputSize > MAX_PCD_UNCOMPRESSED_BYTES) {
    throw new RangeError("PCD uncompressed size exceeds budget");
  }
  const output = new Uint8Array(expectedOutputSize);
  let inPos = 0;
  let outPos = 0;
  const inLen = input.byteLength;

  while (inPos < inLen) {
    const ctrl = input[inPos++];
    if (ctrl < 32) {
      const len = ctrl + 1;
      if (inPos + len > inLen || outPos + len > expectedOutputSize) {
        throw new Error("Corrupt LZF literal run");
      }
      output.set(input.subarray(inPos, inPos + len), outPos);
      inPos += len;
      outPos += len;
    } else {
      let len = ctrl >> 5;
      let ref = outPos - ((ctrl & 0x1f) << 8) - 1;
      if (inPos >= inLen) throw new Error("Truncated LZF back-reference");
      if (len === 7) {
        len += input[inPos++];
        if (inPos >= inLen) throw new Error("Truncated LZF extended length");
      }
      ref -= input[inPos++];
      len += 2;
      if (ref < 0 || outPos + len > expectedOutputSize) {
        throw new Error("Corrupt LZF back-reference");
      }
      for (let i = 0; i < len; i++) {
        output[outPos++] = output[ref++];
      }
    }
  }

  if (outPos !== expectedOutputSize) {
    throw new Error("Incomplete LZF decompression");
  }
  return output;
}

function readScalar(view: DataView, offset: number, type: "I" | "U" | "F", size: number): number {
  if (type === "F") {
    return size === 4 ? view.getFloat32(offset, true) : view.getFloat64(offset, true);
  }
  if (type === "U") {
    if (size === 1) return view.getUint8(offset);
    if (size === 2) return view.getUint16(offset, true);
    if (size === 4) return view.getUint32(offset, true);
    return Number(view.getBigUint64(offset, true));
  }
  if (size === 1) return view.getInt8(offset);
  if (size === 2) return view.getInt16(offset, true);
  if (size === 4) return view.getInt32(offset, true);
  return Number(view.getBigInt64(offset, true));
}

function unpackRgbUint32(packed: number): [number, number, number] {
  return [
    ((packed >>> 16) & 0xff) / 255,
    ((packed >>> 8) & 0xff) / 255,
    (packed & 0xff) / 255,
  ];
}

function unpackAsciiRgb(token: string, type: string): [number, number, number] | undefined {
  const num = Number(token);
  if (!Number.isFinite(num)) return undefined;
  if (type === "F") {
    f32Scratch[0] = num;
    return unpackRgbUint32(u32Scratch[0]);
  }
  return unpackRgbUint32(num >>> 0);
}

function normalizeChannel(val: number, layout: PcdFieldLayout): number {
  if (!Number.isFinite(val)) return 0;
  if (layout.type === "F") return val > 1 ? Math.max(0, Math.min(1, val / 255)) : Math.max(0, Math.min(1, val));
  if (layout.size === 1) return Math.max(0, Math.min(1, val / 255));
  if (layout.size === 2) return Math.max(0, Math.min(1, val / 65535));
  return Math.max(0, Math.min(1, val / 255));
}

export async function readPcd(
  reader: SliceReader,
  options: {
    signal?: AbortSignal;
    sampleCapacity?: number;
    onProgress?: (sampler: PointSampler, done: boolean) => void;
  } = {},
): Promise<ParsedPcdResult> {
  const { signal, sampleCapacity = 200_000, onProgress } = options;
  if (signal?.aborted) throw abortError();

  const headLen = Math.min(reader.size, MAX_PCD_HEADER_BYTES);
  const headBytes = await reader.read(0, headLen);
  if (signal?.aborted) throw abortError();
  const header = parsePcdHeader(headBytes);

  const sampler = new PointSampler(sampleCapacity);
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let lastSent = 0;

  const pushPoint = (
    x: number,
    y: number,
    z: number,
    rgb?: [number, number, number],
    intensity?: number,
  ) => {
    sampler.add(x, y, z, rgb, intensity);
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
    if (onProgress && (sampler.count === 4096 || sampler.count - lastSent >= 200_000)) {
      onProgress(sampler, false);
      lastSent = sampler.count;
    }
  };

  if (header.dataFormat === "ascii") {
    const tokenOffsets: number[] = [];
    let totalTokens = 0;
    for (let i = 0; i < header.fields.length; i++) {
      tokenOffsets.push(totalTokens);
      totalTokens += header.counts[i];
    }
    const xTok = tokenOffsets[header.xIndex];
    const yTok = tokenOffsets[header.yIndex];
    const zTok = tokenOffsets[header.zIndex];
    const rgbTok = header.rgbIndex >= 0 ? tokenOffsets[header.rgbIndex] : -1;
    const rTok = header.rIndex >= 0 ? tokenOffsets[header.rIndex] : -1;
    const gTok = header.gIndex >= 0 ? tokenOffsets[header.gIndex] : -1;
    const bTok = header.bIndex >= 0 ? tokenOffsets[header.bIndex] : -1;
    const intTok = header.intensityIndex >= 0 ? tokenOffsets[header.intensityIndex] : -1;

    const handleLine = (rawLine: string) => {
      if (rawLine.length > MAX_LINE_LENGTH) throw new RangeError("Line budget");
      const text = rawLine.trim();
      if (!text || text.startsWith("#")) return;
      const tokens = text.split(/\s+/);
      if (tokens.length !== totalTokens) throw new Error("Invalid point record");
      const x = Number(tokens[xTok]);
      const y = Number(tokens[yTok]);
      const z = Number(tokens[zTok]);
      let rgb: [number, number, number] | undefined;
      if (rgbTok >= 0) {
        rgb = unpackAsciiRgb(tokens[rgbTok], header.layouts[header.rgbIndex].type);
      } else if (rTok >= 0) {
        rgb = [
          normalizeChannel(Number(tokens[rTok]), header.layouts[header.rIndex]),
          normalizeChannel(Number(tokens[gTok]), header.layouts[header.gIndex]),
          normalizeChannel(Number(tokens[bTok]), header.layouts[header.bIndex]),
        ];
      }
      const intensity = intTok >= 0 ? Number(tokens[intTok]) : undefined;
      pushPoint(x, y, z, rgb, intensity);
    };

    const decoder = new TextDecoder("utf-8");
    let pending = "";
    for (let offset = header.dataOffset; offset < reader.size; offset += ASCII_CHUNK_BYTES) {
      if (signal?.aborted) throw abortError();
      const chunk = await reader.read(offset, Math.min(ASCII_CHUNK_BYTES, reader.size - offset));
      if (chunk.byteLength === 0) break;
      pending += decoder.decode(chunk, { stream: true });
      let start = 0;
      let end: number;
      while ((end = pending.indexOf("\n", start)) >= 0) {
        const line = pending.slice(start, end);
        handleLine(line.endsWith("\r") ? line.slice(0, -1) : line);
        start = end + 1;
      }
      pending = pending.slice(start);
      if (pending.length > MAX_LINE_LENGTH) throw new RangeError("Line budget");
    }
    pending += decoder.decode();
    if (pending.trim()) handleLine(pending);
    if (!sampler.count || (header.expectedPoints !== undefined && sampler.count !== header.expectedPoints)) {
      throw new Error("Incomplete point cloud");
    }
  } else if (header.dataFormat === "binary") {
    const count = header.expectedPoints!;
    const requiredBytes = count * header.pointStride;
    if (!Number.isSafeInteger(requiredBytes) || header.dataOffset + requiredBytes > reader.size) {
      throw new Error("Truncated binary PCD");
    }
    const xL = header.layouts[header.xIndex];
    const yL = header.layouts[header.yIndex];
    const zL = header.layouts[header.zIndex];
    const rgbL = header.rgbIndex >= 0 ? header.layouts[header.rgbIndex] : undefined;
    const rL = header.rIndex >= 0 ? header.layouts[header.rIndex] : undefined;
    const gL = header.gIndex >= 0 ? header.layouts[header.gIndex] : undefined;
    const bL = header.bIndex >= 0 ? header.layouts[header.bIndex] : undefined;
    const intL = header.intensityIndex >= 0 ? header.layouts[header.intensityIndex] : undefined;

    for (let start = 0; start < count; start += BINARY_CHUNK_POINTS) {
      if (signal?.aborted) throw abortError();
      const batch = Math.min(BINARY_CHUNK_POINTS, count - start);
      const chunk = await reader.read(header.dataOffset + start * header.pointStride, batch * header.pointStride);
      const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      for (let i = 0; i < batch; i++) {
        const base = i * header.pointStride;
        const x = readScalar(view, base + xL.offset, xL.type, xL.size);
        const y = readScalar(view, base + yL.offset, yL.type, yL.size);
        const z = readScalar(view, base + zL.offset, zL.type, zL.size);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
        let rgb: [number, number, number] | undefined;
        if (rgbL) {
          rgb = unpackRgbUint32(view.getUint32(base + rgbL.offset, true));
        } else if (rL && gL && bL) {
          rgb = [
            normalizeChannel(readScalar(view, base + rL.offset, rL.type, rL.size), rL),
            normalizeChannel(readScalar(view, base + gL.offset, gL.type, gL.size), gL),
            normalizeChannel(readScalar(view, base + bL.offset, bL.type, bL.size), bL),
          ];
        }
        const intensity = intL ? readScalar(view, base + intL.offset, intL.type, intL.size) : undefined;
        pushPoint(x, y, z, rgb, intensity);
      }
    }
    if (!sampler.count) throw new Error("Empty or non-finite binary PCD");
  } else {
    // DATA binary_compressed: uint32 compressedSize, uint32 uncompressedSize, LZF payload (planar SoA)
    const count = header.expectedPoints!;
    if (header.dataOffset + 8 > reader.size) throw new Error("Truncated binary_compressed PCD header");
    const sizeBytes = await reader.read(header.dataOffset, 8);
    const sizeView = new DataView(sizeBytes.buffer, sizeBytes.byteOffset, sizeBytes.byteLength);
    const compressedSize = sizeView.getUint32(0, true);
    const uncompressedSize = sizeView.getUint32(4, true);

    if (compressedSize > MAX_PCD_COMPRESSED_BYTES || uncompressedSize > MAX_PCD_UNCOMPRESSED_BYTES) {
      throw new RangeError("PCD compressed payload exceeds budget");
    }
    if (compressedSize === 0 || uncompressedSize === 0 || header.dataOffset + 8 + compressedSize > reader.size) {
      throw new Error("Truncated binary_compressed PCD payload");
    }

    const fullStrideBytes = count * header.pointStride;
    const nonPadStride = header.layouts.reduce((sum, l) => (l.name === "_" ? sum : sum + l.size * l.count), 0);
    const nonPadBytes = count * nonPadStride;
    let skipPadding = false;
    if (uncompressedSize === fullStrideBytes) {
      skipPadding = false;
    } else if (nonPadBytes > 0 && uncompressedSize === nonPadBytes) {
      skipPadding = true;
    } else {
      throw new Error("Mismatched binary_compressed PCD uncompressed size");
    }

    if (signal?.aborted) throw abortError();
    const compressed = await reader.read(header.dataOffset + 8, compressedSize);
    if (signal?.aborted) throw abortError();
    const uncompressed = decompressLzf(compressed, uncompressedSize);
    const view = new DataView(uncompressed.buffer, uncompressed.byteOffset, uncompressed.byteLength);

    // Compute planar column byte offsets
    const columnOffsets: number[] = [];
    let colPos = 0;
    for (const layout of header.layouts) {
      columnOffsets.push(colPos);
      if (!skipPadding || layout.name !== "_") {
        colPos += count * layout.size * layout.count;
      }
    }

    const xL = header.layouts[header.xIndex];
    const yL = header.layouts[header.yIndex];
    const zL = header.layouts[header.zIndex];
    const xCol = columnOffsets[header.xIndex];
    const yCol = columnOffsets[header.yIndex];
    const zCol = columnOffsets[header.zIndex];

    const rgbL = header.rgbIndex >= 0 ? header.layouts[header.rgbIndex] : undefined;
    const rgbCol = header.rgbIndex >= 0 ? columnOffsets[header.rgbIndex] : -1;
    const rL = header.rIndex >= 0 ? header.layouts[header.rIndex] : undefined;
    const gL = header.gIndex >= 0 ? header.layouts[header.gIndex] : undefined;
    const bL = header.bIndex >= 0 ? header.layouts[header.bIndex] : undefined;
    const rCol = header.rIndex >= 0 ? columnOffsets[header.rIndex] : -1;
    const gCol = header.gIndex >= 0 ? columnOffsets[header.gIndex] : -1;
    const bCol = header.bIndex >= 0 ? columnOffsets[header.bIndex] : -1;
    const intL = header.intensityIndex >= 0 ? header.layouts[header.intensityIndex] : undefined;
    const intCol = header.intensityIndex >= 0 ? columnOffsets[header.intensityIndex] : -1;

    for (let i = 0; i < count; i++) {
      if ((i & 8191) === 0 && signal?.aborted) throw abortError();
      const x = readScalar(view, xCol + i * xL.size, xL.type, xL.size);
      const y = readScalar(view, yCol + i * yL.size, yL.type, yL.size);
      const z = readScalar(view, zCol + i * zL.size, zL.type, zL.size);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      let rgb: [number, number, number] | undefined;
      if (rgbL) {
        rgb = unpackRgbUint32(view.getUint32(rgbCol + i * 4, true));
      } else if (rL && gL && bL) {
        rgb = [
          normalizeChannel(readScalar(view, rCol + i * rL.size, rL.type, rL.size), rL),
          normalizeChannel(readScalar(view, gCol + i * gL.size, gL.type, gL.size), gL),
          normalizeChannel(readScalar(view, bCol + i * bL.size, bL.type, bL.size), bL),
        ];
      }
      const intensity = intL ? readScalar(view, intCol + i * intL.size, intL.type, intL.size) : undefined;
      pushPoint(x, y, z, rgb, intensity);
    }
    if (!sampler.count) throw new Error("Empty or non-finite binary_compressed PCD");
  }

  onProgress?.(sampler, true);

  return {
    header,
    pointCount: sampler.count,
    bounds: {
      min,
      max,
      size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    },
    samplePoints: sampler.sampleRecords(),
    hasColor: sampler.hasColor,
    hasIntensity: sampler.hasIntensity,
  };
}

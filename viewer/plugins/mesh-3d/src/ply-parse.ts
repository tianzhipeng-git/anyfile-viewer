import { DEFAULT_CHUNK_SIZE, forEachLine, readSlice, sourceByteLength, Uint32Builder, type StreamSource } from "./typed-buffers";

export interface ParsedPlyResult {
  positions: Float32Array;
  normals?: Float32Array;
  colors?: Float32Array;
  uvs?: Float32Array;
  indices?: Uint32Array;
}

type PlyScalarType = "int8" | "uint8" | "int16" | "uint16" | "int32" | "uint32" | "float32" | "float64";

interface PlyProperty {
  name: string;
  list: boolean;
  countType?: PlyScalarType;
  itemType: PlyScalarType;
}

interface PlyElement {
  name: string;
  count: number;
  properties: PlyProperty[];
}

interface PlyHeader {
  format: "ascii" | "binary_little_endian" | "binary_big_endian";
  elements: PlyElement[];
  bodyOffset: number;
}

const MAX_ELEMENT_COUNT = 2_000_000;
const MAX_INDICES = 6_000_000;

const TYPE_MAP: Record<string, PlyScalarType> = {
  char: "int8", int8: "int8",
  uchar: "uint8", uint8: "uint8",
  short: "int16", int16: "int16",
  ushort: "uint16", uint16: "uint16",
  int: "int32", int32: "int32",
  uint: "uint32", uint32: "uint32",
  float: "float32", float32: "float32",
  double: "float64", float64: "float64",
};

const TYPE_SIZE: Record<PlyScalarType, number> = {
  int8: 1, uint8: 1, int16: 2, uint16: 2, int32: 4, uint32: 4, float32: 4, float64: 8,
};

function parseScalarType(raw: string | undefined): PlyScalarType {
  const mapped = raw ? TYPE_MAP[raw] : undefined;
  if (!mapped) throw new Error(`Unsupported PLY type: ${raw}`);
  return mapped;
}

function findHeaderEnd(bytes: Uint8Array): { headerText: string; bodyOffset: number } {
  const text = new TextDecoder("latin1").decode(bytes);
  const match = /(?:^|\r?\n)end_header[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) throw new Error("Missing PLY header");
  const bodyOffset = match.index + match[0].length;
  return { headerText: text.slice(0, match.index), bodyOffset };
}

function parseHeader(bytes: Uint8Array): PlyHeader {
  const { headerText, bodyOffset } = findHeaderEnd(bytes);
  const lines = headerText.split(/\r?\n/);
  if (lines[0]?.trim() !== "ply") throw new Error("Invalid PLY magic");

  let format: PlyHeader["format"] | undefined;
  const elements: PlyElement[] = [];
  let current: PlyElement | undefined;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith("comment") || line.startsWith("obj_info")) continue;
    const parts = line.split(/\s+/);
    const kind = parts[0];
    if (kind === "format") {
      if (parts[1] === "ascii" || parts[1] === "binary_little_endian" || parts[1] === "binary_big_endian") {
        format = parts[1];
      } else {
        throw new Error("Unsupported PLY format");
      }
    } else if (kind === "element") {
      const count = Number(parts[2]);
      if (!parts[1] || !Number.isInteger(count) || count < 0) throw new Error("Invalid PLY element");
      if (count > MAX_ELEMENT_COUNT) throw new RangeError("PLY element budget");
      current = { name: parts[1], count, properties: [] };
      elements.push(current);
    } else if (kind === "property") {
      if (!current) throw new Error("PLY property without element");
      if (parts[1] === "list") {
        if (parts.length < 5) throw new Error("Invalid PLY list property");
        current.properties.push({
          name: parts[4],
          list: true,
          countType: parseScalarType(parts[2]),
          itemType: parseScalarType(parts[3]),
        });
      } else {
        if (parts.length < 3) throw new Error("Invalid PLY property");
        current.properties.push({
          name: parts[2],
          list: false,
          itemType: parseScalarType(parts[1]),
        });
      }
    }
  }

  if (!format) throw new Error("Missing PLY format");
  return { format, elements, bodyOffset };
}

interface VertexLayout {
  x: number; y: number; z: number;
  nx: number; ny: number; nz: number;
  r: number; g: number; b: number;
  colorIsInt: boolean;
  u: number; v: number;
}

function buildVertexLayout(element: PlyElement): VertexLayout {
  const indexOf = (...names: string[]) => element.properties.findIndex((p) => !p.list && names.includes(p.name));
  const x = indexOf("x"), y = indexOf("y"), z = indexOf("z");
  if (x < 0 || y < 0 || z < 0) throw new Error("PLY vertex missing x/y/z");
  const nx = indexOf("nx"), ny = indexOf("ny"), nz = indexOf("nz");
  const r = indexOf("red", "r"), g = indexOf("green", "g"), b = indexOf("blue", "b");
  const u = indexOf("s", "u", "texture_u"), v = indexOf("t", "v", "texture_v");
  const colorProp = r >= 0 ? element.properties[r] : undefined;
  const colorIsInt = Boolean(colorProp && colorProp.itemType !== "float32" && colorProp.itemType !== "float64");
  return { x, y, z, nx, ny, nz, r, g, b, colorIsInt, u, v };
}

class ChunkedBinaryReader {
  private buf: Uint8Array = new Uint8Array(0);
  private view = new DataView(this.buf.buffer);
  private pos = 0;
  private fileOffset: number;
  private readonly totalSize: number;
  private readonly littleEndian: boolean;
  private readonly source: StreamSource;

  constructor(source: StreamSource, startOffset: number, littleEndian: boolean) {
    this.source = source;
    this.fileOffset = startOffset;
    this.totalSize = sourceByteLength(source);
    this.littleEndian = littleEndian;
  }

  async ensure(needed: number): Promise<void> {
    if (this.buf.byteLength - this.pos >= needed) return;
    const remaining = this.buf.byteLength - this.pos;
    if (this.fileOffset >= this.totalSize) throw new Error("Truncated binary PLY");
    const fetchSize = Math.max(DEFAULT_CHUNK_SIZE, needed - remaining);
    const nextChunk = await readSlice(this.source, this.fileOffset, this.fileOffset + fetchSize);
    this.fileOffset += nextChunk.byteLength;
    if (remaining + nextChunk.byteLength < needed) throw new Error("Truncated binary PLY");
    if (remaining === 0) {
      this.buf = nextChunk;
    } else {
      const merged = new Uint8Array(remaining + nextChunk.byteLength);
      merged.set(this.buf.subarray(this.pos), 0);
      merged.set(nextChunk, remaining);
      this.buf = merged;
    }
    this.view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
    this.pos = 0;
  }

  readScalarSync(type: PlyScalarType): number {
    const p = this.pos;
    const le = this.littleEndian;
    let value: number;
    switch (type) {
      case "int8": value = this.view.getInt8(p); break;
      case "uint8": value = this.view.getUint8(p); break;
      case "int16": value = this.view.getInt16(p, le); break;
      case "uint16": value = this.view.getUint16(p, le); break;
      case "int32": value = this.view.getInt32(p, le); break;
      case "uint32": value = this.view.getUint32(p, le); break;
      case "float32": value = this.view.getFloat32(p, le); break;
      case "float64": value = this.view.getFloat64(p, le); break;
    }
    this.pos = p + TYPE_SIZE[type];
    return value;
  }

  async readScalar(type: PlyScalarType): Promise<number> {
    const size = TYPE_SIZE[type];
    if (this.buf.byteLength - this.pos < size) await this.ensure(size);
    return this.readScalarSync(type);
  }
}

export async function parsePlyStreaming(
  source: StreamSource,
): Promise<{ result: ParsedPlyResult; transferables: Transferable[] }> {
  const headerSlice = await readSlice(source, 0, 64 * 1024);
  const header = parseHeader(headerSlice);
  const vertexEl = header.elements.find((e) => e.name === "vertex");
  if (!vertexEl || !vertexEl.count) throw new Error("Empty PLY");
  const faceEl = header.elements.find((e) => e.name === "face");
  const layout = buildVertexLayout(vertexEl);

  const positions = new Float32Array(vertexEl.count * 3);
  const hasNormals = layout.nx >= 0 && layout.ny >= 0 && layout.nz >= 0;
  const hasColors = layout.r >= 0 && layout.g >= 0 && layout.b >= 0;
  const hasUvs = layout.u >= 0 && layout.v >= 0;
  const normals = hasNormals ? new Float32Array(vertexEl.count * 3) : undefined;
  const colors = hasColors ? new Float32Array(vertexEl.count * 3) : undefined;
  const uvs = hasUvs ? new Float32Array(vertexEl.count * 2) : undefined;
  const indices = faceEl && faceEl.count > 0 ? new Uint32Builder(Math.min(faceEl.count * 3, MAX_INDICES), MAX_INDICES) : undefined;
  const colorScale = layout.colorIsInt ? 1 / 255 : 1;

  const pushFace = (poly: number[]) => {
    if (!indices || poly.length < 3) return;
    const v0 = poly[0];
    if (v0 < 0 || v0 >= vertexEl.count) throw new Error("Invalid PLY face index");
    for (let i = 1; i + 1 < poly.length; i++) {
      const a = poly[i], b = poly[i + 1];
      if (a < 0 || a >= vertexEl.count || b < 0 || b >= vertexEl.count) throw new Error("Invalid PLY face index");
      indices.push3(v0, a, b);
    }
  };

  if (header.format === "ascii") {
    const bodySource: StreamSource =
      source instanceof Blob ? source.slice(header.bodyOffset)
        : source instanceof Uint8Array ? source.subarray(header.bodyOffset)
          : new Uint8Array(source, header.bodyOffset);

    let elIdx = 0;
    let rowIdx = 0;
    while (elIdx < header.elements.length && header.elements[elIdx].count === 0) elIdx++;

    await forEachLine(bodySource, (rawLine) => {
      const line = rawLine.trim();
      if (!line || elIdx >= header.elements.length) return;
      const el = header.elements[elIdx];
      const parts = line.split(/\s+/);

      if (el.name === "vertex") {
        let tok = 0;
        const pOff = rowIdx * 3;
        const uvOff = rowIdx * 2;
        for (let pi = 0; pi < el.properties.length; pi++) {
          const prop = el.properties[pi];
          if (prop.list) {
            const len = Number(parts[tok++]);
            if (!Number.isInteger(len) || len < 0) throw new Error("Invalid PLY list");
            tok += len;
            continue;
          }
          const val = Number(parts[tok++]);
          if (!Number.isFinite(val)) throw new Error("Invalid PLY number");
          if (pi === layout.x) positions[pOff] = val;
          else if (pi === layout.y) positions[pOff + 1] = val;
          else if (pi === layout.z) positions[pOff + 2] = val;
          else if (normals && pi === layout.nx) normals[pOff] = val;
          else if (normals && pi === layout.ny) normals[pOff + 1] = val;
          else if (normals && pi === layout.nz) normals[pOff + 2] = val;
          else if (colors && pi === layout.r) colors[pOff] = val * colorScale;
          else if (colors && pi === layout.g) colors[pOff + 1] = val * colorScale;
          else if (colors && pi === layout.b) colors[pOff + 2] = val * colorScale;
          else if (uvs && pi === layout.u) uvs[uvOff] = val;
          else if (uvs && pi === layout.v) uvs[uvOff + 1] = val;
        }
      } else if (el.name === "face") {
        let tok = 0;
        for (const prop of el.properties) {
          if (prop.list) {
            const len = Number(parts[tok++]);
            if (!Number.isInteger(len) || len < 0 || len > 10_000) throw new Error("Invalid PLY face");
            if (prop.name === "vertex_indices" || prop.name === "vertex_index") {
              const poly: number[] = [];
              for (let k = 0; k < len; k++) poly.push(Number(parts[tok++]));
              pushFace(poly);
            } else {
              tok += len;
            }
          } else {
            tok++;
          }
        }
      }

      rowIdx++;
      if (rowIdx >= el.count) {
        rowIdx = 0;
        elIdx++;
        while (elIdx < header.elements.length && header.elements[elIdx].count === 0) elIdx++;
      }
    });

    if (elIdx < header.elements.length) throw new Error("Incomplete ASCII PLY");
  } else {
    const reader = new ChunkedBinaryReader(source, header.bodyOffset, header.format === "binary_little_endian");
    for (const el of header.elements) {
      const fixedRowSize = el.properties.every((p) => !p.list)
        ? el.properties.reduce((sum, p) => sum + TYPE_SIZE[p.itemType], 0)
        : 0;

      for (let row = 0; row < el.count; row++) {
        if (fixedRowSize > 0) await reader.ensure(fixedRowSize);
        if (el.name === "vertex") {
          const pOff = row * 3;
          const uvOff = row * 2;
          for (let pi = 0; pi < el.properties.length; pi++) {
            const prop = el.properties[pi];
            if (prop.list) {
              const len = await reader.readScalar(prop.countType!);
              if (len < 0 || len > 10_000) throw new Error("Invalid PLY list");
              await reader.ensure(len * TYPE_SIZE[prop.itemType]);
              for (let k = 0; k < len; k++) reader.readScalarSync(prop.itemType);
              continue;
            }
            const val = fixedRowSize > 0 ? reader.readScalarSync(prop.itemType) : await reader.readScalar(prop.itemType);
            if (!Number.isFinite(val)) throw new Error("Invalid PLY number");
            if (pi === layout.x) positions[pOff] = val;
            else if (pi === layout.y) positions[pOff + 1] = val;
            else if (pi === layout.z) positions[pOff + 2] = val;
            else if (normals && pi === layout.nx) normals[pOff] = val;
            else if (normals && pi === layout.ny) normals[pOff + 1] = val;
            else if (normals && pi === layout.nz) normals[pOff + 2] = val;
            else if (colors && pi === layout.r) colors[pOff] = val * colorScale;
            else if (colors && pi === layout.g) colors[pOff + 1] = val * colorScale;
            else if (colors && pi === layout.b) colors[pOff + 2] = val * colorScale;
            else if (uvs && pi === layout.u) uvs[uvOff] = val;
            else if (uvs && pi === layout.v) uvs[uvOff + 1] = val;
          }
        } else if (el.name === "face") {
          for (const prop of el.properties) {
            if (prop.list) {
              const len = await reader.readScalar(prop.countType!);
              if (len < 0 || len > 10_000) throw new Error("Invalid PLY face");
              await reader.ensure(len * TYPE_SIZE[prop.itemType]);
              if (prop.name === "vertex_indices" || prop.name === "vertex_index") {
                const poly: number[] = [];
                for (let k = 0; k < len; k++) poly.push(reader.readScalarSync(prop.itemType));
                pushFace(poly);
              } else {
                for (let k = 0; k < len; k++) reader.readScalarSync(prop.itemType);
              }
            } else {
              await reader.readScalar(prop.itemType);
            }
          }
        } else {
          for (const prop of el.properties) {
            if (prop.list) {
              const len = await reader.readScalar(prop.countType!);
              if (len < 0 || len > 100_000) throw new Error("Invalid PLY list");
              await reader.ensure(len * TYPE_SIZE[prop.itemType]);
              for (let k = 0; k < len; k++) reader.readScalarSync(prop.itemType);
            } else {
              await reader.readScalar(prop.itemType);
            }
          }
        }
      }
    }
  }

  const finalIndices = indices && indices.length > 0 ? indices.finish() : undefined;
  const transferables: Transferable[] = [positions.buffer];
  if (normals) transferables.push(normals.buffer);
  if (colors) transferables.push(colors.buffer);
  if (uvs) transferables.push(uvs.buffer);
  if (finalIndices) transferables.push(finalIndices.buffer);

  return {
    result: { positions, normals, colors, uvs, indices: finalIndices },
    transferables,
  };
}

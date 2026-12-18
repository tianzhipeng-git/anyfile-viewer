import { abortError, type BinarySource } from "@anyfile/viewer-protocol";
import { PointSampler } from "./sampler";

export interface Bounds3D {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
}

export interface PointFieldInfo {
  name: string;
  type: string;
  size?: number;
  count?: number;
}

export interface PcdHeaderMeta {
  version?: string;
  fields: string[];
  sizes: number[];
  types: string[];
  counts: number[];
  width?: number;
  height?: number;
  viewpoint?: string;
  expectedPoints?: number;
  dataFormat?: string;
}

export interface ParsedTextCloud {
  format: "pcd" | "xyz";
  pointCount: number;
  bounds: Bounds3D;
  fields: PointFieldInfo[];
  columns: number;
  samplePoints: [number, number, number][];
  pcdHeader?: PcdHeaderMeta;
}

const CHUNK_SIZE = 256 * 1024;
const MAX_LINE_LENGTH = 65_536;
const MAX_PCD_HEADER_LINES = 128;

function extractSamplePoints(sampler: PointSampler): [number, number, number][] {
  const n = Math.min(sampler.count, sampler.capacity);
  const out: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const off = i * 3;
    out.push([sampler.positions[off], sampler.positions[off + 1], sampler.positions[off + 2]]);
  }
  return out;
}

export async function parseTextPointCloud(
  source: BinarySource,
  format: "pcd" | "xyz",
  signal: AbortSignal,
  sampleCapacity = 100,
): Promise<ParsedTextCloud> {
  if (signal.aborted) throw abortError();
  const isPcd = format === "pcd";
  const sampler = new PointSampler(sampleCapacity);

  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];

  let body = !isPcd;
  let headers = 0;
  let fields = ["x", "y", "z"];
  let sizes: number[] = [];
  let types: string[] = [];
  let counts: number[] = [];
  let version: string | undefined;
  let width: number | undefined;
  let height: number | undefined;
  let viewpoint: string | undefined;
  let expectedPoints: number | undefined;
  let dataFormat: string | undefined;
  let columns = 3;
  let xIdx = 0;
  let yIdx = 1;
  let zIdx = 2;

  const handleLine = (rawLine: string) => {
    if (rawLine.length > MAX_LINE_LENGTH) throw new RangeError("Line budget");
    const text = rawLine.trim();
    if (!text || text.startsWith("#")) return;
    const tokens = text.split(/\s+/);

    if (!body) {
      if (++headers > MAX_PCD_HEADER_LINES) throw new Error("PCD header limit");
      const key = tokens.shift()?.toUpperCase();
      if (key === "VERSION") version = tokens.join(" ");
      else if (key === "FIELDS" || key === "FIELD") fields = tokens;
      else if (key === "SIZE") sizes = tokens.map(Number);
      else if (key === "TYPE") types = tokens;
      else if (key === "COUNT") {
        if (tokens.some((v) => v !== "1")) throw new Error("PCD vector fields unsupported");
        counts = tokens.map(Number);
      } else if (key === "WIDTH") {
        const w = Number(tokens[0]);
        if (Number.isSafeInteger(w) && w >= 0) width = w;
      } else if (key === "HEIGHT") {
        const h = Number(tokens[0]);
        if (Number.isSafeInteger(h) && h >= 0) height = h;
      } else if (key === "VIEWPOINT") {
        viewpoint = tokens.join(" ");
      } else if (key === "POINTS") {
        expectedPoints = Number(tokens[0]);
        if (!Number.isSafeInteger(expectedPoints) || expectedPoints < 0) throw new Error("Invalid point count");
      } else if (key === "DATA") {
        dataFormat = tokens[0]?.toLowerCase();
        if (dataFormat !== "ascii" || !["x", "y", "z"].every((k) => fields.includes(k))) {
          throw new Error("Unsupported PCD encoding");
        }
        xIdx = fields.indexOf("x");
        yIdx = fields.indexOf("y");
        zIdx = fields.indexOf("z");
        columns = fields.length;
        body = true;
      }
      return;
    }

    if (tokens.length < 3 || (isPcd && tokens.length !== fields.length)) {
      throw new Error("Invalid point record");
    }
    if (!isPcd && sampler.count === 0) {
      columns = tokens.length;
    }
    const x = Number(tokens[xIdx]);
    const y = Number(tokens[yIdx]);
    const z = Number(tokens[zIdx]);
    sampler.add(x, y, z);
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  };

  const decoder = new TextDecoder("utf-8");
  let pending = "";
  for (let offset = 0; offset < source.size; offset += CHUNK_SIZE) {
    if (signal.aborted) throw abortError();
    const chunk = await source.read(offset, Math.min(CHUNK_SIZE, source.size - offset), signal);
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

  if (!body || !sampler.count || (expectedPoints !== undefined && sampler.count !== expectedPoints)) {
    throw new Error("Incomplete point cloud");
  }

  const fieldInfos: PointFieldInfo[] = isPcd
    ? fields.map((name, i) => ({
        name,
        type: types[i] ?? "F",
        ...(Number.isFinite(sizes[i]) ? { size: sizes[i] } : {}),
        ...(Number.isFinite(counts[i]) ? { count: counts[i] } : {}),
      }))
    : Array.from({ length: columns }, (_, i) => ({
        name: i === 0 ? "x" : i === 1 ? "y" : i === 2 ? "z" : `col_${i + 1}`,
        type: "float",
      }));

  return {
    format,
    pointCount: sampler.count,
    bounds: {
      min,
      max,
      size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    },
    fields: fieldInfos,
    columns,
    samplePoints: extractSamplePoints(sampler),
    ...(isPcd
      ? {
          pcdHeader: {
            ...(version ? { version } : {}),
            fields,
            sizes,
            types,
            counts,
            ...(width !== undefined ? { width } : {}),
            ...(height !== undefined ? { height } : {}),
            ...(viewpoint ? { viewpoint } : {}),
            ...(expectedPoints !== undefined ? { expectedPoints } : {}),
            ...(dataFormat ? { dataFormat } : {}),
          },
        }
      : {}),
  };
}

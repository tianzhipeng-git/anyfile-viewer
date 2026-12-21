import { abortError, type BinarySource } from "@anyfile/viewer-protocol";
import { PointSampler, type PointSampleRecord } from "./sampler";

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

export interface ParsedXyzCloud {
  format: "xyz";
  pointCount: number;
  bounds: Bounds3D;
  fields: PointFieldInfo[];
  columns: number;
  samplePoints: PointSampleRecord[];
  hasColor: boolean;
  hasIntensity: boolean;
}

const CHUNK_SIZE = 256 * 1024;
const MAX_LINE_LENGTH = 65_536;

export async function parseXyzPointCloud(
  source: BinarySource,
  signal: AbortSignal,
  sampleCapacity = 100,
): Promise<ParsedXyzCloud> {
  if (signal.aborted) throw abortError();
  const sampler = new PointSampler(sampleCapacity);

  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let columns = 3;

  const handleLine = (rawLine: string) => {
    if (rawLine.length > MAX_LINE_LENGTH) throw new RangeError("Line budget");
    const text = rawLine.trim();
    if (!text || text.startsWith("#")) return;
    const tokens = text.split(/\s+/);
    if (tokens.length < 3) throw new Error("Invalid point record");
    if (sampler.count === 0) columns = tokens.length;

    const x = Number(tokens[0]);
    const y = Number(tokens[1]);
    const z = Number(tokens[2]);
    let rgb: [number, number, number] | undefined;
    let intensity: number | undefined;
    if (tokens.length >= 6) {
      const r = Number(tokens[3]);
      const g = Number(tokens[4]);
      const b = Number(tokens[5]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) rgb = [r, g, b];
      if (tokens.length >= 7) {
        const i = Number(tokens[6]);
        if (Number.isFinite(i)) intensity = i;
      }
    } else if (tokens.length === 4) {
      const i = Number(tokens[3]);
      if (Number.isFinite(i)) intensity = i;
    }

    sampler.add(x, y, z, rgb, intensity);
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

  if (!sampler.count) throw new Error("Incomplete point cloud");

  const fieldInfos: PointFieldInfo[] = Array.from({ length: columns }, (_, i) => {
    if (i === 0) return { name: "x", type: "float" };
    if (i === 1) return { name: "y", type: "float" };
    if (i === 2) return { name: "z", type: "float" };
    if (columns === 4 && i === 3) return { name: "intensity", type: "float" };
    if (columns >= 6 && i === 3) return { name: "r", type: "float" };
    if (columns >= 6 && i === 4) return { name: "g", type: "float" };
    if (columns >= 6 && i === 5) return { name: "b", type: "float" };
    if (columns >= 7 && i === 6) return { name: "intensity", type: "float" };
    return { name: `col_${i + 1}`, type: "float" };
  });

  return {
    format: "xyz",
    pointCount: sampler.count,
    bounds: {
      min,
      max,
      size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    },
    fields: fieldInfos,
    columns,
    samplePoints: sampler.sampleRecords(),
    hasColor: sampler.hasColor,
    hasIntensity: sampler.hasIntensity,
  };
}

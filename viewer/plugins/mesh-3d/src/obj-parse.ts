import { Float32Builder, forEachLine, type StreamSource } from "./typed-buffers";

export interface ObjPrimitiveData {
  kind: "mesh" | "line" | "points";
  name: string;
  materialName: string;
  positions: Float32Array;
  normals?: Float32Array;
  uvs?: Float32Array;
  colors?: Float32Array;
}

export interface ParsedObjResult {
  primitives: ObjPrimitiveData[];
  mtllibs: string[];
}

interface Bucket {
  kind: "mesh" | "line" | "points";
  name: string;
  materialName: string;
  positions: Float32Builder;
  normals?: Float32Builder;
  uvs?: Float32Builder;
  colors?: Float32Builder;
  vertexCount: number;
}

const MAX_VERTICES = 2_000_000;
const MAX_ATTRIBUTES = 4_000_000;
const MAX_EXPANDED = 3_000_000;
const MAX_GROUPS = 4096;
const MAX_MTLLIBS = 32;

function resolveIndex(raw: string, count: number): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n === 0) throw new Error("Invalid OBJ index");
  const idx = n > 0 ? n - 1 : count + n;
  if (idx < 0 || idx >= count) throw new Error("OBJ index out of range");
  return idx;
}

function parseOptionalIndex(raw: string | undefined, count: number): number {
  if (!raw) return -1;
  const n = Number(raw);
  if (!Number.isInteger(n) || n === 0) return -1;
  const idx = n > 0 ? n - 1 : count + n;
  return idx >= 0 && idx < count ? idx : -1;
}

function parseFinite(token: string | undefined): number {
  const value = Number(token);
  if (!Number.isFinite(value)) throw new Error("Invalid OBJ number");
  return value;
}

export async function parseObjStreaming(
  source: StreamSource,
): Promise<{ result: ParsedObjResult; transferables: Transferable[] }> {
  const srcPos = new Float32Builder(1024, MAX_VERTICES * 3);
  const srcNorm = new Float32Builder(1024, MAX_ATTRIBUTES * 3);
  const srcUv = new Float32Builder(1024, MAX_ATTRIBUTES * 2);
  let srcCol: Float32Builder | undefined;

  let vertexCount = 0;
  let normalCount = 0;
  let uvCount = 0;
  let expandedCount = 0;
  let groupCount = 0;

  const mtllibs: string[] = [];
  const buckets: Bucket[] = [];
  const bucketMap = new Map<string, Bucket>();

  let currentName = "";
  let currentMaterial = "";

  const getBucket = (kind: "mesh" | "line" | "points"): Bucket => {
    const key = `${kind}\0${currentName}\0${currentMaterial}`;
    let bucket = bucketMap.get(key);
    if (!bucket) {
      if (buckets.length >= MAX_GROUPS) throw new RangeError("OBJ draw group budget");
      bucket = {
        kind,
        name: currentName,
        materialName: currentMaterial,
        positions: new Float32Builder(1024, MAX_EXPANDED * 3),
        vertexCount: 0,
      };
      bucketMap.set(key, bucket);
      buckets.push(bucket);
    }
    return bucket;
  };

  const pushVertex = (bucket: Bucket, vi: number, vti: number, vni: number) => {
    const pData = srcPos.data;
    const pOff = vi * 3;
    bucket.positions.push3(pData[pOff], pData[pOff + 1], pData[pOff + 2]);

    if (vni >= 0) {
      if (!bucket.normals) {
        bucket.normals = new Float32Builder(Math.max(1024, (bucket.vertexCount + 1) * 3), MAX_EXPANDED * 3);
        for (let k = 0; k < bucket.vertexCount; k++) bucket.normals.push3(0, 0, 0);
      }
      const nData = srcNorm.data;
      const nOff = vni * 3;
      bucket.normals.push3(nData[nOff], nData[nOff + 1], nData[nOff + 2]);
    } else if (bucket.normals) {
      bucket.normals.push3(0, 0, 0);
    }

    if (vti >= 0) {
      if (!bucket.uvs) {
        bucket.uvs = new Float32Builder(Math.max(1024, (bucket.vertexCount + 1) * 2), MAX_EXPANDED * 2);
        for (let k = 0; k < bucket.vertexCount; k++) bucket.uvs.push2(0, 0);
      }
      const tData = srcUv.data;
      const tOff = vti * 2;
      bucket.uvs.push2(tData[tOff], tData[tOff + 1]);
    } else if (bucket.uvs) {
      bucket.uvs.push2(0, 0);
    }

    if (srcCol) {
      if (!bucket.colors) {
        bucket.colors = new Float32Builder(Math.max(1024, (bucket.vertexCount + 1) * 3), MAX_EXPANDED * 3);
        for (let k = 0; k < bucket.vertexCount; k++) bucket.colors.push3(1, 1, 1);
      }
      const cData = srcCol.data;
      const cOff = vi * 3;
      bucket.colors.push3(cData[cOff], cData[cOff + 1], cData[cOff + 2]);
    }

    bucket.vertexCount++;
  };

  await forEachLine(source, (rawLine) => {
    const hash = rawLine.indexOf("#");
    const line = (hash >= 0 ? rawLine.slice(0, hash) : rawLine).trim();
    if (!line) return;

    const firstSpace = line.search(/\s/);
    const kind = firstSpace < 0 ? line : line.slice(0, firstSpace);
    const rest = firstSpace < 0 ? "" : line.slice(firstSpace + 1).trim();

    if (kind === "v") {
      if (++vertexCount > MAX_VERTICES) throw new RangeError("OBJ vertex budget");
      const parts = rest.split(/\s+/);
      if (parts.length < 3) throw new Error("Invalid OBJ vertex");
      srcPos.push3(parseFinite(parts[0]), parseFinite(parts[1]), parseFinite(parts[2]));
      if (parts.length >= 6) {
        if (!srcCol) {
          srcCol = new Float32Builder(Math.max(1024, vertexCount * 3), MAX_VERTICES * 3);
          for (let k = 0; k < vertexCount - 1; k++) srcCol.push3(1, 1, 1);
        }
        srcCol.push3(parseFinite(parts[3]), parseFinite(parts[4]), parseFinite(parts[5]));
      } else if (srcCol) {
        srcCol.push3(1, 1, 1);
      }
      return;
    }

    if (kind === "vn") {
      if (++normalCount + uvCount > MAX_ATTRIBUTES) throw new RangeError("OBJ attribute budget");
      const parts = rest.split(/\s+/);
      if (parts.length < 3) throw new Error("Invalid OBJ normal");
      srcNorm.push3(parseFinite(parts[0]), parseFinite(parts[1]), parseFinite(parts[2]));
      return;
    }

    if (kind === "vt") {
      if (++uvCount + normalCount > MAX_ATTRIBUTES) throw new RangeError("OBJ attribute budget");
      const parts = rest.split(/\s+/);
      if (parts.length < 2) throw new Error("Invalid OBJ uv");
      srcUv.push2(parseFinite(parts[0]), parseFinite(parts[1]));
      return;
    }

    if (kind === "f") {
      const parts = rest ? rest.split(/\s+/) : [];
      if (parts.length < 3) return;
      expandedCount += (parts.length - 2) * 3;
      if (expandedCount > MAX_EXPANDED) throw new RangeError("OBJ expanded geometry budget");

      const n = parts.length;
      const vIdx = new Int32Array(n);
      const tIdx = new Int32Array(n);
      const nIdx = new Int32Array(n);
      for (let i = 0; i < n; i++) {
        const segs = parts[i].split("/");
        vIdx[i] = resolveIndex(segs[0], vertexCount);
        tIdx[i] = parseOptionalIndex(segs[1], uvCount);
        nIdx[i] = parseOptionalIndex(segs[2], normalCount);
      }
      const bucket = getBucket("mesh");
      for (let i = 1; i + 1 < n; i++) {
        pushVertex(bucket, vIdx[0], tIdx[0], nIdx[0]);
        pushVertex(bucket, vIdx[i], tIdx[i], nIdx[i]);
        pushVertex(bucket, vIdx[i + 1], tIdx[i + 1], nIdx[i + 1]);
      }
      return;
    }

    if (kind === "l") {
      const parts = rest ? rest.split(/\s+/) : [];
      if (parts.length < 2) return;
      expandedCount += (parts.length - 1) * 2;
      if (expandedCount > MAX_EXPANDED) throw new RangeError("OBJ expanded geometry budget");

      const bucket = getBucket("line");
      for (let i = 0; i + 1 < parts.length; i++) {
        const a = parts[i].split("/");
        const b = parts[i + 1].split("/");
        pushVertex(bucket, resolveIndex(a[0], vertexCount), parseOptionalIndex(a[1], uvCount), -1);
        pushVertex(bucket, resolveIndex(b[0], vertexCount), parseOptionalIndex(b[1], uvCount), -1);
      }
      return;
    }

    if (kind === "p") {
      const parts = rest ? rest.split(/\s+/) : [];
      if (!parts.length) return;
      expandedCount += parts.length;
      if (expandedCount > MAX_EXPANDED) throw new RangeError("OBJ expanded geometry budget");

      const bucket = getBucket("points");
      for (let i = 0; i < parts.length; i++) {
        pushVertex(bucket, resolveIndex(parts[i], vertexCount), -1, -1);
      }
      return;
    }

    if (kind === "o" || kind === "g") {
      if (++groupCount > MAX_GROUPS) throw new RangeError("OBJ draw group budget");
      currentName = rest;
      return;
    }

    if (kind === "usemtl") {
      if (++groupCount > MAX_GROUPS) throw new RangeError("OBJ draw group budget");
      currentMaterial = rest;
      return;
    }

    if (kind === "mtllib" && rest) {
      if (mtllibs.length >= MAX_MTLLIBS) throw new RangeError("OBJ mtllib budget");
      mtllibs.push(rest);
    }
  }, { maxLineLength: 65536, joinBackslash: true });

  const primitives: ObjPrimitiveData[] = [];
  const transferables: Transferable[] = [];
  for (const bucket of buckets) {
    if (!bucket.vertexCount) continue;
    const positions = bucket.positions.finish();
    transferables.push(positions.buffer);
    const normals = bucket.normals?.finish();
    if (normals) transferables.push(normals.buffer);
    const uvs = bucket.uvs?.finish();
    if (uvs) transferables.push(uvs.buffer);
    const colors = bucket.colors?.finish();
    if (colors) transferables.push(colors.buffer);
    primitives.push({
      kind: bucket.kind,
      name: bucket.name,
      materialName: bucket.materialName,
      positions,
      normals,
      uvs,
      colors,
    });
  }

  return { result: { primitives, mtllibs }, transferables };
}

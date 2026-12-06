import {
  abortError,
  isViewerAbortError,
  readStreamBounded,
  ViewerError,
} from "@anyfile/viewer-protocol";
import { SCENE_3D_LIMITS, type ParsedSplatCloud } from "./types";

const SPLAT_STRIDE = 32;
const SPZ_MAGIC = 0x5053474e; // "NGSP" little-endian
const SPZ_HEADER_BYTES = 16;
const SH_C0 = 0.28209479177387814;
const SPZ_COLOR_SCALE = 0.15;
const SQRT1_2 = Math.SQRT1_2;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function halfToFloat(bits: number): number {
  const sign = (bits & 0x8000) !== 0 ? -1 : 1;
  const exp = (bits >>> 10) & 0x1f;
  const frac = bits & 0x03ff;
  if (exp === 0) {
    return sign * Math.pow(2, -14) * (frac / 1024);
  }
  if (exp === 31) {
    return frac === 0 ? sign * Infinity : NaN;
  }
  return sign * Math.pow(2, exp - 15) * (1 + frac / 1024);
}

/**
 * Computes symmetric 3D covariance matrix Σ = R * diag(s^2) * R^T from unit quaternion (qx, qy, qz, qw)
 * and linear scales (sx, sy, sz), writing [xx, xy, xz] to covA and [yy, yz, zz] to covB.
 */
function writeCovariance3d(
  outIndex: number,
  qx: number,
  qy: number,
  qz: number,
  qw: number,
  sx: number,
  sy: number,
  sz: number,
  covA: Float32Array,
  covB: Float32Array,
): void {
  const norm = Math.hypot(qx, qy, qz, qw);
  let x = 0;
  let y = 0;
  let z = 0;
  let w = 1;
  if (norm > 1e-6) {
    const inv = 1 / norm;
    x = qx * inv;
    y = qy * inv;
    z = qz * inv;
    w = qw * inv;
  }

  // Rotation matrix columns scaled by (sx, sy, sz): M = R * S
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;

  const m00 = (1 - 2 * (yy + zz)) * sx;
  const m01 = (2 * (xy - wz)) * sy;
  const m02 = (2 * (xz + wy)) * sz;

  const m10 = (2 * (xy + wz)) * sx;
  const m11 = (1 - 2 * (xx + zz)) * sy;
  const m12 = (2 * (yz - wx)) * sz;

  const m20 = (2 * (xz - wy)) * sx;
  const m21 = (2 * (yz + wx)) * sy;
  const m22 = (1 - 2 * (xx + yy)) * sz;

  const base = outIndex * 3;
  // Σ = M * M^T
  covA[base] = m00 * m00 + m01 * m01 + m02 * m02;
  covA[base + 1] = m00 * m10 + m01 * m11 + m02 * m12;
  covA[base + 2] = m00 * m20 + m01 * m21 + m02 * m22;
  covB[base] = m10 * m10 + m11 * m11 + m12 * m12;
  covB[base + 1] = m10 * m20 + m11 * m21 + m12 * m22;
  covB[base + 2] = m20 * m20 + m21 * m21 + m22 * m22;
}

function rebasePositions(
  rawPositions: Float64Array,
  count: number,
): {
  positions: Float32Array<ArrayBuffer>;
  origin: [number, number, number];
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  worldMin: [number, number, number];
  worldMax: [number, number, number];
} {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < count; i += 1) {
    const x = rawPositions[i * 3];
    const y = rawPositions[i * 3 + 1];
    const z = rawPositions[i * 3 + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const ox = (minX + maxX) * 0.5;
  const oy = (minY + maxY) * 0.5;
  const oz = (minZ + maxZ) * 0.5;
  const positions = new Float32Array(new ArrayBuffer(count * 3 * 4));
  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = rawPositions[i * 3] - ox;
    positions[i * 3 + 1] = rawPositions[i * 3 + 1] - oy;
    positions[i * 3 + 2] = rawPositions[i * 3 + 2] - oz;
  }

  return {
    positions,
    origin: [ox, oy, oz],
    boundsMin: [minX - ox, minY - oy, minZ - oz],
    boundsMax: [maxX - ox, maxY - oy, maxZ - oz],
    worldMin: [minX, minY, minZ],
    worldMax: [maxX, maxY, maxZ],
  };
}

/**
 * Decodes standard antimatter15 binary `.splat` data (32 bytes per Gaussian).
 */
export function parseSplatBytes(bytes: Uint8Array): ParsedSplatCloud {
  if (bytes.byteLength < SPLAT_STRIDE || bytes.byteLength % SPLAT_STRIDE !== 0) {
    throw new ViewerError("invalid-file", "Invalid .splat file: byte length must be a positive multiple of 32.");
  }
  if (bytes.byteLength > SCENE_3D_LIMITS.maxInputBytes) {
    throw new ViewerError("resource-limit", "Splat file exceeds the 256 MiB input limit.");
  }

  const totalCount = bytes.byteLength / SPLAT_STRIDE;
  const stride = totalCount > SCENE_3D_LIMITS.maxSplatCount
    ? Math.ceil(totalCount / SCENE_3D_LIMITS.maxSplatCount)
    : 1;
  const count = Math.ceil(totalCount / stride);

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rawPositions = new Float64Array(count * 3);
  const covA = new Float32Array(new ArrayBuffer(count * 3 * 4));
  const covB = new Float32Array(new ArrayBuffer(count * 3 * 4));
  const colors = new Float32Array(new ArrayBuffer(count * 4 * 4));

  let out = 0;
  for (let i = 0; i < totalCount; i += stride) {
    const base = i * SPLAT_STRIDE;
    const px = view.getFloat32(base, true);
    const py = view.getFloat32(base + 4, true);
    const pz = view.getFloat32(base + 8, true);
    const sx = view.getFloat32(base + 12, true);
    const sy = view.getFloat32(base + 16, true);
    const sz = view.getFloat32(base + 20, true);
    if (
      !Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz) ||
      !Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz) ||
      sx < 0 || sy < 0 || sz < 0
    ) {
      throw new ViewerError("invalid-file", "Splat file contains non-finite or negative coordinates/scales.");
    }

    rawPositions[out * 3] = px;
    rawPositions[out * 3 + 1] = py;
    rawPositions[out * 3 + 2] = pz;

    colors[out * 4] = bytes[base + 24] / 255;
    colors[out * 4 + 1] = bytes[base + 25] / 255;
    colors[out * 4 + 2] = bytes[base + 26] / 255;
    colors[out * 4 + 3] = bytes[base + 27] / 255;

    // .splat stores quaternion as (w, x, y, z) in uint8 [0..255] mapped to [-1..1]
    const qw = (bytes[base + 28] - 128) / 128;
    const qx = (bytes[base + 29] - 128) / 128;
    const qy = (bytes[base + 30] - 128) / 128;
    const qz = (bytes[base + 31] - 128) / 128;
    writeCovariance3d(out, qx, qy, qz, qw, sx, sy, sz, covA, covB);
    out += 1;
  }

  const rebased = rebasePositions(rawPositions, out);
  return {
    kind: "splat",
    totalCount,
    count: out,
    shDegree: 0,
    ...rebased,
    covA,
    covB,
    colors,
  };
}

function unpackSpzV3Quaternion(comp: number): [number, number, number, number] {
  const cMask = 0x1ff; // 9 bits magnitude
  const iLargest = comp >>> 30;
  const q: [number, number, number, number] = [0, 0, 0, 0];
  let sumSq = 0;
  let bits = comp;
  for (let i = 3; i >= 0; i -= 1) {
    if (i === iLargest) continue;
    const mag = bits & cMask;
    const neg = (bits >>> 9) & 1;
    bits >>>= 10;
    let val = SQRT1_2 * (mag / cMask);
    if (neg === 1) val = -val;
    q[i] = val;
    sumSq += val * val;
  }
  q[iLargest] = Math.sqrt(Math.max(0, 1 - sumSq));
  return q;
}

/**
 * Decodes uncompressed SPZ binary payload (versions 1, 2, and 3).
 */
export function parseSpzPayload(bytes: Uint8Array): ParsedSplatCloud {
  if (bytes.byteLength < SPZ_HEADER_BYTES) {
    throw new ViewerError("invalid-file", "Truncated SPZ header.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== SPZ_MAGIC) {
    throw new ViewerError("invalid-file", "Invalid SPZ magic header (expected NGSP).");
  }
  const version = view.getUint32(4, true);
  if (version < 1 || version > 3) {
    throw new ViewerError("invalid-file", `Unsupported SPZ version (${version}).`);
  }
  const totalCount = view.getUint32(8, true);
  const shDegree = bytes[12];
  const fractionalBits = bytes[13];
  const flags = bytes[14];
  const antialiased = (flags & 1) !== 0;

  if (totalCount === 0 || shDegree > 3) {
    throw new ViewerError("invalid-file", "Invalid SPZ header metadata.");
  }

  const posBytesPerPoint = version === 1 ? 6 : 9;
  const rotBytesPerPoint = version === 3 ? 4 : 3;
  const shDim = (shDegree + 1) * (shDegree + 1) - 1;
  const posOffset = SPZ_HEADER_BYTES;
  const alphaOffset = posOffset + totalCount * posBytesPerPoint;
  const colorOffset = alphaOffset + totalCount;
  const scaleOffset = colorOffset + totalCount * 3;
  const rotOffset = scaleOffset + totalCount * 3;
  const shOffset = rotOffset + totalCount * rotBytesPerPoint;
  const expectedMinBytes = shOffset + totalCount * shDim * 3;

  if (bytes.byteLength < expectedMinBytes) {
    throw new ViewerError("invalid-file", "Truncated SPZ payload.");
  }

  const stride = totalCount > SCENE_3D_LIMITS.maxSplatCount
    ? Math.ceil(totalCount / SCENE_3D_LIMITS.maxSplatCount)
    : 1;
  const count = Math.ceil(totalCount / stride);

  const rawPositions = new Float64Array(count * 3);
  const covA = new Float32Array(new ArrayBuffer(count * 3 * 4));
  const covB = new Float32Array(new ArrayBuffer(count * 3 * 4));
  const colors = new Float32Array(new ArrayBuffer(count * 4 * 4));
  const posScale = 1 / (1 << fractionalBits);

  let out = 0;
  for (let i = 0; i < totalCount; i += stride) {
    // 1. Position
    let px: number;
    let py: number;
    let pz: number;
    if (version === 1) {
      const pBase = posOffset + i * 6;
      px = halfToFloat(view.getUint16(pBase, true));
      py = halfToFloat(view.getUint16(pBase + 2, true));
      pz = halfToFloat(view.getUint16(pBase + 4, true));
    } else {
      const pBase = posOffset + i * 9;
      let fx = bytes[pBase] | (bytes[pBase + 1] << 8) | (bytes[pBase + 2] << 16);
      let fy = bytes[pBase + 3] | (bytes[pBase + 4] << 8) | (bytes[pBase + 5] << 16);
      let fz = bytes[pBase + 6] | (bytes[pBase + 7] << 8) | (bytes[pBase + 8] << 16);
      if (fx & 0x800000) fx |= ~0xffffff;
      if (fy & 0x800000) fy |= ~0xffffff;
      if (fz & 0x800000) fz |= ~0xffffff;
      px = fx * posScale;
      py = fy * posScale;
      pz = fz * posScale;
    }
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) {
      throw new ViewerError("invalid-file", "SPZ file contains non-finite coordinates.");
    }
    rawPositions[out * 3] = px;
    rawPositions[out * 3 + 1] = py;
    rawPositions[out * 3 + 2] = pz;

    // 2. Alpha + DC Color
    const cBase = colorOffset + i * 3;
    const rSh = (bytes[cBase] / 255 - 0.5) / SPZ_COLOR_SCALE;
    const gSh = (bytes[cBase + 1] / 255 - 0.5) / SPZ_COLOR_SCALE;
    const bSh = (bytes[cBase + 2] / 255 - 0.5) / SPZ_COLOR_SCALE;
    colors[out * 4] = clamp01(0.5 + SH_C0 * rSh);
    colors[out * 4 + 1] = clamp01(0.5 + SH_C0 * gSh);
    colors[out * 4 + 2] = clamp01(0.5 + SH_C0 * bSh);
    colors[out * 4 + 3] = bytes[alphaOffset + i] / 255;

    // 3. Linear scale from quantized log-scale
    const sBase = scaleOffset + i * 3;
    const sx = Math.exp(bytes[sBase] / 16 - 10);
    const sy = Math.exp(bytes[sBase + 1] / 16 - 10);
    const sz = Math.exp(bytes[sBase + 2] / 16 - 10);

    // 4. Rotation quaternion
    let qx: number;
    let qy: number;
    let qz: number;
    let qw: number;
    if (version === 3) {
      const comp = view.getUint32(rotOffset + i * 4, true);
      [qx, qy, qz, qw] = unpackSpzV3Quaternion(comp);
    } else {
      const rBase = rotOffset + i * 3;
      qx = bytes[rBase] / 127.5 - 1;
      qy = bytes[rBase + 1] / 127.5 - 1;
      qz = bytes[rBase + 2] / 127.5 - 1;
      qw = Math.sqrt(Math.max(0, 1 - qx * qx - qy * qy - qz * qz));
    }

    writeCovariance3d(out, qx, qy, qz, qw, sx, sy, sz, covA, covB);
    out += 1;
  }

  const rebased = rebasePositions(rawPositions, out);
  return {
    kind: "spz",
    totalCount,
    count: out,
    version,
    shDegree,
    antialiased,
    ...rebased,
    covA,
    covB,
    colors,
  };
}

/**
 * Decompresses and decodes a gzip-compressed `.spz` file with strict output byte bounds.
 */
export async function parseSpzBlob(input: Blob | Uint8Array<ArrayBuffer>, signal: AbortSignal): Promise<ParsedSplatCloud> {
  if (signal.aborted) throw abortError();
  const size = input instanceof Blob ? input.size : input.byteLength;
  if (size > SCENE_3D_LIMITS.maxInputBytes) {
    throw new ViewerError("resource-limit", "SPZ file exceeds the 256 MiB input limit.");
  }
  if (typeof DecompressionStream === "undefined") {
    throw new ViewerError("unsupported-environment", "Gzip decompression requires DecompressionStream.");
  }
  const blob = input instanceof Blob ? input : new Blob([input]);
  const stream = blob.stream().pipeThrough(
    new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>,
  );
  let inflated: Uint8Array<ArrayBuffer>;
  try {
    inflated = await readStreamBounded(stream, SCENE_3D_LIMITS.maxSpzDecompressedBytes, signal);
  } catch (error) {
    if (signal.aborted || isViewerAbortError(error)) throw abortError();
    if (error instanceof RangeError) {
      throw new ViewerError("resource-limit", "Decompressed SPZ payload exceeds the 256 MiB budget.", { cause: error });
    }
    throw new ViewerError("invalid-file", "Unable to decompress SPZ gzip stream.", { cause: error });
  }
  return parseSpzPayload(inflated);
}

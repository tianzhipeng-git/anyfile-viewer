import { ViewerError } from "@anyfile/viewer-protocol";
import {
  MAX_SLICE_DIMENSION,
  MAX_VOLUME_VOXELS,
  type VolumeDataType,
  type VolumeStats,
  type VoxelTypedArray,
} from "./types";

export function bytesPerComponent(dataType: VolumeDataType): number {
  switch (dataType) {
    case "int8":
    case "uint8":
    case "rgb24":
    case "rgba32":
      return 1;
    case "int16":
    case "uint16":
      return 2;
    case "int32":
    case "uint32":
    case "float32":
      return 4;
    case "int64":
    case "uint64":
    case "float64":
      return 8;
  }
}

export function validateVolumeDimensions(
  nx: number,
  ny: number,
  nz: number,
  nt: number,
  components: 1 | 3 | 4,
): number {
  if (
    !Number.isInteger(nx) || !Number.isInteger(ny) || !Number.isInteger(nz) || !Number.isInteger(nt) ||
    nx < 1 || ny < 1 || nz < 1 || nt < 1
  ) {
    throw new ViewerError("invalid-file", `Invalid volume dimensions: ${nx}×${ny}×${nz}×${nt}.`);
  }
  if (nx > MAX_SLICE_DIMENSION || ny > MAX_SLICE_DIMENSION || nz > MAX_SLICE_DIMENSION) {
    throw new ViewerError(
      "resource-limit",
      `Volume dimension (${nx}×${ny}×${nz}) exceeds the ${MAX_SLICE_DIMENSION} slice dimension limit.`,
    );
  }
  const totalVoxels = nx * ny * nz * nt;
  if (!Number.isSafeInteger(totalVoxels) || totalVoxels > MAX_VOLUME_VOXELS) {
    throw new ViewerError(
      "resource-limit",
      `Volume contains ${totalVoxels.toLocaleString()} voxels, exceeding the ${MAX_VOLUME_VOXELS.toLocaleString()} voxel limit.`,
    );
  }
  const totalScalars = totalVoxels * components;
  if (!Number.isSafeInteger(totalScalars)) {
    throw new ViewerError("resource-limit", "Volume scalar buffer size overflows safe bounds.");
  }
  return totalVoxels;
}

const SYSTEM_LITTLE_ENDIAN = new Uint16Array(new Uint8Array([1, 0]).buffer)[0] === 1;

/**
 * Decodes raw binary voxel bytes into an appropriately typed TypedArray, handling endianness
 * and 64-bit integer conversion cleanly without external dependencies.
 */
export function decodeBinaryVoxels(
  raw: Uint8Array,
  dataType: VolumeDataType,
  totalScalars: number,
  littleEndian: boolean,
): VoxelTypedArray {
  const bpc = bytesPerComponent(dataType);
  const requiredBytes = totalScalars * bpc;
  if (raw.byteLength < requiredBytes) {
    throw new ViewerError(
      "invalid-file",
      `Volume voxel data is truncated (${raw.byteLength} bytes available, ${requiredBytes} bytes expected).`,
    );
  }

  const view = new DataView(raw.buffer, raw.byteOffset, requiredBytes);

  if (dataType === "uint8" || dataType === "rgb24" || dataType === "rgba32") {
    return new Uint8Array(raw.buffer, raw.byteOffset, totalScalars).slice();
  }
  if (dataType === "int8") {
    return new Int8Array(raw.buffer, raw.byteOffset, totalScalars).slice();
  }

  // Fast path when native endianness matches and alignment is satisfied
  const aligned = (raw.byteOffset % bpc) === 0;
  if (littleEndian === SYSTEM_LITTLE_ENDIAN && aligned && dataType !== "int64" && dataType !== "uint64") {
    switch (dataType) {
      case "int16":
        return new Int16Array(raw.buffer, raw.byteOffset, totalScalars).slice();
      case "uint16":
        return new Uint16Array(raw.buffer, raw.byteOffset, totalScalars).slice();
      case "int32":
        return new Int32Array(raw.buffer, raw.byteOffset, totalScalars).slice();
      case "uint32":
        return new Uint32Array(raw.buffer, raw.byteOffset, totalScalars).slice();
      case "float32":
        return new Float32Array(raw.buffer, raw.byteOffset, totalScalars).slice();
      case "float64":
        return new Float64Array(raw.buffer, raw.byteOffset, totalScalars).slice();
    }
  }

  switch (dataType) {
    case "int16": {
      const out = new Int16Array(totalScalars);
      for (let i = 0; i < totalScalars; i += 1) out[i] = view.getInt16(i * 2, littleEndian);
      return out;
    }
    case "uint16": {
      const out = new Uint16Array(totalScalars);
      for (let i = 0; i < totalScalars; i += 1) out[i] = view.getUint16(i * 2, littleEndian);
      return out;
    }
    case "int32": {
      const out = new Int32Array(totalScalars);
      for (let i = 0; i < totalScalars; i += 1) out[i] = view.getInt32(i * 4, littleEndian);
      return out;
    }
    case "uint32": {
      const out = new Uint32Array(totalScalars);
      for (let i = 0; i < totalScalars; i += 1) out[i] = view.getUint32(i * 4, littleEndian);
      return out;
    }
    case "float32": {
      const out = new Float32Array(totalScalars);
      for (let i = 0; i < totalScalars; i += 1) out[i] = view.getFloat32(i * 4, littleEndian);
      return out;
    }
    case "float64": {
      const out = new Float64Array(totalScalars);
      for (let i = 0; i < totalScalars; i += 1) out[i] = view.getFloat64(i * 8, littleEndian);
      return out;
    }
    case "int64": {
      const out = new Float64Array(totalScalars);
      for (let i = 0; i < totalScalars; i += 1) out[i] = Number(view.getBigInt64(i * 8, littleEndian));
      return out;
    }
    case "uint64": {
      const out = new Float64Array(totalScalars);
      for (let i = 0; i < totalScalars; i += 1) out[i] = Number(view.getBigUint64(i * 8, littleEndian));
      return out;
    }
  }
}

/**
 * Computes intensity statistics (min, max, mean, p02, p98) and a sensible default Window/Level.
 * Uses deterministic uniform striding to stay fast even on large 3D/4D volumes.
 */
export function computeVolumeStats(
  voxels: VoxelTypedArray,
  components: 1 | 3 | 4,
  slope: number,
  intercept: number,
  calMin?: number,
  calMax?: number,
): VolumeStats {
  if (components > 1) {
    return {
      min: 0,
      max: 255,
      mean: 127.5,
      p02: 0,
      p98: 255,
      defaultWindow: { center: 127.5, width: 255 },
    };
  }

  const count = voxels.length;
  if (count === 0) {
    return {
      min: 0,
      max: 1,
      mean: 0,
      p02: 0,
      p98: 1,
      defaultWindow: { center: 0.5, width: 1 },
    };
  }

  const MAX_SAMPLES = 65_536;
  const stride = Math.max(1, Math.floor(count / MAX_SAMPLES));
  const samples: number[] = [];
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let sum = 0;
  let finiteCount = 0;

  for (let i = 0; i < count; i += stride) {
    const val = voxels[i] * slope + intercept;
    if (!Number.isFinite(val)) continue;
    if (val < min) min = val;
    if (val > max) max = val;
    sum += val;
    finiteCount += 1;
    samples.push(val);
  }

  if (finiteCount === 0) {
    return {
      min: 0,
      max: 1,
      mean: 0,
      p02: 0,
      p98: 1,
      defaultWindow: { center: 0.5, width: 1 },
    };
  }

  samples.sort((a, b) => a - b);
  const p02 = samples[Math.floor((samples.length - 1) * 0.02)];
  const p98 = samples[Math.floor((samples.length - 1) * 0.98)];
  const mean = sum / finiteCount;

  // Use header display calibration range if valid and non-degenerate; otherwise p02..p98 (or min..max)
  let low = p02;
  let high = p98;
  if (
    typeof calMin === "number" && typeof calMax === "number" &&
    Number.isFinite(calMin) && Number.isFinite(calMax) && calMax > calMin
  ) {
    low = calMin;
    high = calMax;
  } else if (high <= low) {
    low = min;
    high = max;
  }

  const width = Math.max(1e-6, high - low);
  const center = (low + high) / 2;

  return {
    min,
    max,
    mean,
    p02,
    p98,
    defaultWindow: { center, width },
  };
}

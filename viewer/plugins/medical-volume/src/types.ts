export const MAX_VOLUME_INPUT_BYTES = 256 * 1024 * 1024;
export const MAX_VOLUME_DECOMPRESSED_BYTES = 512 * 1024 * 1024;
export const MAX_VOLUME_VOXELS = 128 * 1024 * 1024;
export const MAX_SLICE_DIMENSION = 8192;

/** Ceiling for decoding a single volume on the worker thread. */
export const VOLUME_DECODE_TIMEOUT_MS = 120_000;

export type VolumeFormatKind = "nifti-1" | "nifti-2" | "nrrd";

export type VolumeDataType =
  | "int8"
  | "uint8"
  | "int16"
  | "uint16"
  | "int32"
  | "uint32"
  | "int64"
  | "uint64"
  | "float32"
  | "float64"
  | "rgb24"
  | "rgba32";

export type VolumePlane = "axial" | "coronal" | "sagittal";

export type ColormapId = "grayscale" | "viridis" | "hot" | "turbo" | "bone";

export interface WindowLevel {
  readonly center: number;
  readonly width: number;
}

export interface VolumeMetadataEntry {
  readonly key: string;
  readonly value: string;
}

export interface VolumeStats {
  readonly min: number;
  readonly max: number;
  readonly mean: number;
  readonly p02: number;
  readonly p98: number;
  readonly defaultWindow: WindowLevel;
}

/**
 * 4x4 row-major affine matrix mapping voxel indices (i, j, k, 1) to physical mm (x, y, z, 1).
 */
export type AffineMatrix4x4 = readonly [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
];

export type VoxelTypedArray =
  | Int8Array
  | Uint8Array
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array;

export interface VolumeData {
  readonly format: VolumeFormatKind;
  readonly compressed: boolean;
  readonly dataType: VolumeDataType;
  /** Number of scalar components per voxel (1 for scalar, 3 for RGB, 4 for RGBA). */
  readonly components: 1 | 3 | 4;
  /** Spatial dimensions [nx, ny, nz] and optional 4th time/volume dimension nt. */
  readonly dims: readonly [number, number, number];
  readonly dimT: number;
  /** Physical voxel spacing [sx, sy, sz] in spatial units (typically mm). */
  readonly spacing: readonly [number, number, number];
  readonly spaceUnit: string;
  readonly timeSpacing?: number;
  readonly timeUnit?: string;
  /** Intensity rescale: displayed = raw * slope + intercept. */
  readonly slope: number;
  readonly intercept: number;
  /** Optional affine matrix from voxel (i,j,k) to physical (x,y,z). */
  readonly affine?: AffineMatrix4x4;
  readonly coordinateSpace?: string;
  readonly description?: string;
  /** Contiguous voxel buffer in X-fastest (i + j*nx + k*nx*ny + t*nx*ny*nz) order. */
  readonly voxels: VoxelTypedArray;
  readonly stats: VolumeStats;
  readonly metadata: readonly VolumeMetadataEntry[];
}

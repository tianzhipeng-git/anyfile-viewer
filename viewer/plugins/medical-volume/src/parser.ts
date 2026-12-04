import {
  abortError,
  readBlob,
  ViewerError,
  type WorkspaceReader,
} from "@anyfile/viewer-protocol";
import { gunzipBounded, isGzipMagic } from "./decompress";
import { parseNiftiBytes } from "./nifti-parser";
import { parseNrrdBytes } from "./nrrd-parser";
import { detectNiftiHeader, detectNrrdHeader } from "./probe";
import {
  MAX_VOLUME_DECOMPRESSED_BYTES,
  MAX_VOLUME_INPUT_BYTES,
  type VolumeData,
} from "./types";

export async function parseVolumeBytes(
  bytes: Uint8Array<ArrayBuffer>,
  signal: AbortSignal,
  options?: { readonly relativePath?: string; readonly workspace?: WorkspaceReader },
): Promise<VolumeData> {
  if (signal.aborted) throw abortError();
  if (bytes.byteLength > MAX_VOLUME_INPUT_BYTES) {
    throw new ViewerError(
      "resource-limit",
      `Volume file (${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MiB) exceeds the 256 MiB limit.`,
    );
  }

  if (detectNrrdHeader(bytes) !== null) {
    return parseNrrdBytes(bytes, signal, options);
  }

  if (detectNiftiHeader(bytes) !== null) {
    return parseNiftiBytes(bytes, false);
  }

  if (isGzipMagic(bytes)) {
    const inflated = await gunzipBounded(bytes, MAX_VOLUME_DECOMPRESSED_BYTES, signal);
    if (signal.aborted) throw abortError();
    if (detectNiftiHeader(inflated) !== null) {
      return parseNiftiBytes(inflated, true);
    }
    throw new ViewerError("invalid-file", "Gzipped file does not contain a valid NIfTI volume.");
  }

  throw new ViewerError("invalid-file", "Unrecognized medical or scientific volume format.");
}

export async function parseVolumeFile(
  file: File,
  signal: AbortSignal,
  options?: { readonly relativePath?: string; readonly workspace?: WorkspaceReader },
): Promise<VolumeData> {
  if (signal.aborted) throw abortError();
  if (file.size > MAX_VOLUME_INPUT_BYTES) {
    throw new ViewerError(
      "resource-limit",
      `Volume file (${(file.size / (1024 * 1024)).toFixed(1)} MiB) exceeds the 256 MiB limit.`,
    );
  }
  const bytes = await readBlob(file, signal);
  if (signal.aborted) throw abortError();
  return parseVolumeBytes(bytes, signal, options);
}

/**
 * Reads the calibrated voxel intensity at (i, j, k, t).
 * For RGB/RGBA volumes returns the [r, g, b] or [r, g, b, a] tuple; for scalar returns the rescaled number.
 */
export function getVoxelValue(
  volume: VolumeData,
  i: number,
  j: number,
  k: number,
  t = 0,
): number | readonly number[] {
  const [nx, ny, nz] = volume.dims;
  const cx = Math.max(0, Math.min(nx - 1, Math.floor(i)));
  const cy = Math.max(0, Math.min(ny - 1, Math.floor(j)));
  const cz = Math.max(0, Math.min(nz - 1, Math.floor(k)));
  const ct = Math.max(0, Math.min(volume.dimT - 1, Math.floor(t)));

  const voxelIndex = ((ct * nz + cz) * ny + cy) * nx + cx;
  if (volume.components === 1) {
    return volume.voxels[voxelIndex] * volume.slope + volume.intercept;
  }
  const base = voxelIndex * volume.components;
  if (volume.components === 3) {
    return [volume.voxels[base], volume.voxels[base + 1], volume.voxels[base + 2]];
  }
  return [
    volume.voxels[base],
    volume.voxels[base + 1],
    volume.voxels[base + 2],
    volume.voxels[base + 3],
  ];
}

/**
 * Transforms voxel index (i, j, k) to physical coordinates (x, y, z) using the volume affine or spacing.
 */
export function voxelToPhysical(
  volume: VolumeData,
  i: number,
  j: number,
  k: number,
): readonly [number, number, number] {
  const m = volume.affine;
  if (m) {
    return [
      m[0] * i + m[1] * j + m[2] * k + m[3],
      m[4] * i + m[5] * j + m[6] * k + m[7],
      m[8] * i + m[9] * j + m[10] * k + m[11],
    ];
  }
  return [
    i * volume.spacing[0],
    j * volume.spacing[1],
    k * volume.spacing[2],
  ];
}

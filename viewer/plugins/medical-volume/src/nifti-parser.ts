import { ViewerError } from "@anyfile/viewer-protocol";
import { computeVolumeStats, decodeBinaryVoxels, validateVolumeDimensions } from "./stats";
import type {
  AffineMatrix4x4,
  VolumeData,
  VolumeDataType,
  VolumeMetadataEntry,
} from "./types";

const NIFTI1_HEADER_SIZE = 348;
const NIFTI2_HEADER_SIZE = 540;

const XFORM_NAMES: Readonly<Record<number, string>> = {
  0: "Unknown",
  1: "Scanner Anatomical",
  2: "Aligned Anatomical",
  3: "Talairach",
  4: "MNI 152",
  5: "Template Other",
};

function decodeNullTerminatedAscii(bytes: Uint8Array, start: number, length: number): string {
  let end = start;
  const limit = Math.min(bytes.length, start + length);
  while (end < limit && bytes[end] !== 0) end += 1;
  return new TextDecoder("latin1").decode(bytes.subarray(start, end)).trim();
}

function mapNiftiDatatype(code: number): { readonly dataType: VolumeDataType; readonly components: 1 | 3 | 4 } {
  switch (code) {
    case 2: return { dataType: "uint8", components: 1 };
    case 4: return { dataType: "int16", components: 1 };
    case 8: return { dataType: "int32", components: 1 };
    case 16: return { dataType: "float32", components: 1 };
    case 64: return { dataType: "float64", components: 1 };
    case 128: return { dataType: "rgb24", components: 3 };
    case 256: return { dataType: "int8", components: 1 };
    case 512: return { dataType: "uint16", components: 1 };
    case 768: return { dataType: "uint32", components: 1 };
    case 1024: return { dataType: "int64", components: 1 };
    case 1280: return { dataType: "uint64", components: 1 };
    case 2304: return { dataType: "rgba32", components: 4 };
    default:
      throw new ViewerError("invalid-file", `Unsupported NIfTI datatype code: ${code}.`);
  }
}

function decodeSpatialUnit(xyztUnits: number): string {
  switch (xyztUnits & 0x07) {
    case 1: return "m";
    case 2: return "mm";
    case 3: return "µm";
    default: return "mm";
  }
}

function decodeTimeUnit(xyztUnits: number): string | undefined {
  switch (xyztUnits & 0x38) {
    case 8: return "s";
    case 16: return "ms";
    case 24: return "µs";
    case 32: return "Hz";
    case 40: return "ppm";
    case 48: return "rad/s";
    default: return undefined;
  }
}

function buildQformAffine(
  b: number,
  c: number,
  d: number,
  qoffsetX: number,
  qoffsetY: number,
  qoffsetZ: number,
  pixdim1: number,
  pixdim2: number,
  pixdim3: number,
  qfac: number,
): AffineMatrix4x4 {
  const aSq = Math.max(0, 1 - (b * b + c * c + d * d));
  const a = Math.sqrt(aSq);
  const r11 = a * a + b * b - c * c - d * d;
  const r12 = 2 * (b * c - a * d);
  const r13 = 2 * (b * d + a * c);
  const r21 = 2 * (b * c + a * d);
  const r22 = a * a + c * c - b * b - d * d;
  const r23 = 2 * (c * d - a * b);
  const r31 = 2 * (b * d - a * c);
  const r32 = 2 * (c * d + a * b);
  const r33 = a * a + d * d - b * b - c * c;
  const q = qfac < 0 ? -1 : 1;
  const sx = Math.abs(pixdim1) || 1;
  const sy = Math.abs(pixdim2) || 1;
  const sz = (Math.abs(pixdim3) || 1) * q;

  return [
    r11 * sx, r12 * sy, r13 * sz, qoffsetX,
    r21 * sx, r22 * sy, r23 * sz, qoffsetY,
    r31 * sx, r32 * sy, r33 * sz, qoffsetZ,
    0, 0, 0, 1,
  ];
}

export function parseNiftiBytes(bytes: Uint8Array, compressed: boolean): VolumeData {
  if (bytes.length < NIFTI1_HEADER_SIZE) {
    throw new ViewerError("invalid-file", "File is too small to contain a valid NIfTI header.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sizeLE = view.getInt32(0, true);
  const sizeBE = view.getInt32(0, false);

  let isNifti2 = false;
  let littleEndian = true;

  if (sizeLE === NIFTI1_HEADER_SIZE) {
    isNifti2 = false;
    littleEndian = true;
  } else if (sizeBE === NIFTI1_HEADER_SIZE) {
    isNifti2 = false;
    littleEndian = false;
  } else if (sizeLE === NIFTI2_HEADER_SIZE) {
    isNifti2 = true;
    littleEndian = true;
  } else if (sizeBE === NIFTI2_HEADER_SIZE) {
    isNifti2 = true;
    littleEndian = false;
  } else {
    throw new ViewerError("invalid-file", "Invalid NIfTI header size field.");
  }

  if (isNifti2 && bytes.length < NIFTI2_HEADER_SIZE) {
    throw new ViewerError("invalid-file", "File is too small to contain a valid NIfTI-2 header.");
  }

  const magic = isNifti2
    ? decodeNullTerminatedAscii(bytes, 4, 4)
    : decodeNullTerminatedAscii(bytes, 344, 4);

  if (magic === "ni1" || magic === "ni2") {
    throw new ViewerError(
      "missing-related-file",
      "Detached NIfTI header (.hdr/.img pair) requires the companion .img voxel file.",
    );
  }
  if ((isNifti2 && magic !== "n+2") || (!isNifti2 && magic !== "n+1")) {
    throw new ViewerError("invalid-file", `Unrecognized NIfTI magic signature: "${magic}".`);
  }

  let ndim: number;
  let nx: number;
  let ny: number;
  let nz: number;
  let nt: number;
  let datatypeCode: number;
  let voxOffset: number;
  let sclSlope: number;
  let sclInter: number;
  let calMax: number;
  let calMin: number;
  let qformCode: number;
  let sformCode: number;
  let pixdim0: number;
  let pixdim1: number;
  let pixdim2: number;
  let pixdim3: number;
  let pixdim4: number;
  let xyztUnits: number;
  let descrip: string;
  let affine: AffineMatrix4x4 | undefined;
  let coordinateSpace: string | undefined;

  if (!isNifti2) {
    ndim = view.getInt16(40, littleEndian);
    nx = view.getInt16(42, littleEndian);
    ny = Math.max(1, view.getInt16(44, littleEndian));
    nz = Math.max(1, view.getInt16(46, littleEndian));
    nt = ndim >= 4 ? Math.max(1, view.getInt16(48, littleEndian)) : 1;
    datatypeCode = view.getInt16(70, littleEndian);
    pixdim0 = view.getFloat32(76, littleEndian);
    pixdim1 = view.getFloat32(80, littleEndian);
    pixdim2 = view.getFloat32(84, littleEndian);
    pixdim3 = view.getFloat32(88, littleEndian);
    pixdim4 = view.getFloat32(92, littleEndian);
    voxOffset = Math.max(NIFTI1_HEADER_SIZE, Math.floor(view.getFloat32(108, littleEndian)));
    sclSlope = view.getFloat32(112, littleEndian);
    sclInter = view.getFloat32(116, littleEndian);
    xyztUnits = bytes[123];
    calMax = view.getFloat32(124, littleEndian);
    calMin = view.getFloat32(128, littleEndian);
    descrip = decodeNullTerminatedAscii(bytes, 148, 80);
    qformCode = view.getInt16(252, littleEndian);
    sformCode = view.getInt16(254, littleEndian);

    if (sformCode > 0) {
      affine = [
        view.getFloat32(280, littleEndian), view.getFloat32(284, littleEndian), view.getFloat32(288, littleEndian), view.getFloat32(292, littleEndian),
        view.getFloat32(296, littleEndian), view.getFloat32(300, littleEndian), view.getFloat32(304, littleEndian), view.getFloat32(308, littleEndian),
        view.getFloat32(312, littleEndian), view.getFloat32(316, littleEndian), view.getFloat32(320, littleEndian), view.getFloat32(324, littleEndian),
        0, 0, 0, 1,
      ];
      coordinateSpace = XFORM_NAMES[sformCode] ?? `sform (${sformCode})`;
    } else if (qformCode > 0) {
      affine = buildQformAffine(
        view.getFloat32(256, littleEndian),
        view.getFloat32(260, littleEndian),
        view.getFloat32(264, littleEndian),
        view.getFloat32(268, littleEndian),
        view.getFloat32(272, littleEndian),
        view.getFloat32(276, littleEndian),
        pixdim1, pixdim2, pixdim3, pixdim0,
      );
      coordinateSpace = XFORM_NAMES[qformCode] ?? `qform (${qformCode})`;
    }
  } else {
    datatypeCode = view.getInt16(12, littleEndian);
    ndim = Number(view.getBigInt64(16, littleEndian));
    nx = Number(view.getBigInt64(24, littleEndian));
    ny = Math.max(1, Number(view.getBigInt64(32, littleEndian)));
    nz = Math.max(1, Number(view.getBigInt64(40, littleEndian)));
    nt = ndim >= 4 ? Math.max(1, Number(view.getBigInt64(48, littleEndian))) : 1;
    pixdim0 = view.getFloat64(104, littleEndian);
    pixdim1 = view.getFloat64(112, littleEndian);
    pixdim2 = view.getFloat64(120, littleEndian);
    pixdim3 = view.getFloat64(128, littleEndian);
    pixdim4 = view.getFloat64(136, littleEndian);
    voxOffset = Math.max(NIFTI2_HEADER_SIZE, Number(view.getBigInt64(168, littleEndian)));
    sclSlope = view.getFloat64(176, littleEndian);
    sclInter = view.getFloat64(184, littleEndian);
    calMax = view.getFloat64(192, littleEndian);
    calMin = view.getFloat64(200, littleEndian);
    descrip = decodeNullTerminatedAscii(bytes, 240, 80);
    qformCode = view.getInt32(344, littleEndian);
    sformCode = view.getInt32(348, littleEndian);
    xyztUnits = view.getInt32(500, littleEndian);

    if (sformCode > 0) {
      affine = [
        view.getFloat64(400, littleEndian), view.getFloat64(408, littleEndian), view.getFloat64(416, littleEndian), view.getFloat64(424, littleEndian),
        view.getFloat64(432, littleEndian), view.getFloat64(440, littleEndian), view.getFloat64(448, littleEndian), view.getFloat64(456, littleEndian),
        view.getFloat64(464, littleEndian), view.getFloat64(472, littleEndian), view.getFloat64(480, littleEndian), view.getFloat64(488, littleEndian),
        0, 0, 0, 1,
      ];
      coordinateSpace = XFORM_NAMES[sformCode] ?? `sform (${sformCode})`;
    } else if (qformCode > 0) {
      affine = buildQformAffine(
        view.getFloat64(352, littleEndian),
        view.getFloat64(360, littleEndian),
        view.getFloat64(368, littleEndian),
        view.getFloat64(376, littleEndian),
        view.getFloat64(384, littleEndian),
        view.getFloat64(392, littleEndian),
        pixdim1, pixdim2, pixdim3, pixdim0,
      );
      coordinateSpace = XFORM_NAMES[qformCode] ?? `qform (${qformCode})`;
    }
  }

  if (ndim < 1 || ndim > 7) {
    throw new ViewerError("invalid-file", `Invalid NIfTI dimension count: ${ndim}.`);
  }
  if (ndim > 4) {
    throw new ViewerError("invalid-file", `Unsupported NIfTI dimension count (${ndim}D); only 1D–4D volumes are supported.`);
  }

  const { dataType, components } = mapNiftiDatatype(datatypeCode);
  const totalVoxels = validateVolumeDimensions(nx, ny, nz, nt, components);
  const totalScalars = totalVoxels * components;

  if (voxOffset > bytes.length) {
    throw new ViewerError("invalid-file", `NIfTI voxel offset (${voxOffset}) exceeds file size (${bytes.length}).`);
  }

  const voxels = decodeBinaryVoxels(bytes.subarray(voxOffset), dataType, totalScalars, littleEndian);
  const slope = Number.isFinite(sclSlope) && sclSlope !== 0 ? sclSlope : 1;
  const intercept = Number.isFinite(sclSlope) && sclSlope !== 0 && Number.isFinite(sclInter) ? sclInter : 0;

  const sx = Number.isFinite(pixdim1) && Math.abs(pixdim1) > 0 ? Math.abs(pixdim1) : 1;
  const sy = Number.isFinite(pixdim2) && Math.abs(pixdim2) > 0 ? Math.abs(pixdim2) : 1;
  const sz = Number.isFinite(pixdim3) && Math.abs(pixdim3) > 0 ? Math.abs(pixdim3) : 1;
  const spaceUnit = decodeSpatialUnit(xyztUnits);
  const timeUnit = decodeTimeUnit(xyztUnits);
  const timeSpacing = nt > 1 && Number.isFinite(pixdim4) && pixdim4 > 0 ? pixdim4 : undefined;

  const stats = computeVolumeStats(
    voxels,
    components,
    slope,
    intercept,
    calMax > calMin ? calMin : undefined,
    calMax > calMin ? calMax : undefined,
  );

  const metadata: VolumeMetadataEntry[] = [
    { key: "Format", value: isNifti2 ? "NIfTI-2" : "NIfTI-1" },
    { key: "Endianness", value: littleEndian ? "Little-endian" : "Big-endian" },
    { key: "Dimensions", value: nt > 1 ? `${nx} × ${ny} × ${nz} × ${nt}` : `${nx} × ${ny} × ${nz}` },
    { key: "Voxel Spacing", value: `${sx.toFixed(3)} × ${sy.toFixed(3)} × ${sz.toFixed(3)} ${spaceUnit}` },
    { key: "Data Type", value: `${dataType} (code ${datatypeCode})` },
    { key: "Voxel Offset", value: `${voxOffset} bytes` },
    { key: "Rescale", value: `slope=${slope}, intercept=${intercept}` },
    { key: "sform / qform", value: `sform=${sformCode} (${XFORM_NAMES[sformCode] ?? "Other"}), qform=${qformCode} (${XFORM_NAMES[qformCode] ?? "Other"})` },
  ];
  if (descrip) metadata.push({ key: "Description", value: descrip });
  if (timeSpacing !== undefined) {
    metadata.push({ key: "Time Step", value: `${timeSpacing} ${timeUnit ?? "s"}` });
  }

  return {
    format: isNifti2 ? "nifti-2" : "nifti-1",
    compressed,
    dataType,
    components,
    dims: [nx, ny, nz],
    dimT: nt,
    spacing: [sx, sy, sz],
    spaceUnit,
    timeSpacing,
    timeUnit,
    slope,
    intercept,
    affine,
    coordinateSpace,
    description: descrip || undefined,
    voxels,
    stats,
    metadata,
  };
}

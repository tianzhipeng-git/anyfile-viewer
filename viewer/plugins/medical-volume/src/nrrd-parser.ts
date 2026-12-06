import {
  abortError,
  readBlob,
  ViewerError,
  type WorkspaceReader,
} from "@anyfile/viewer-protocol";
import { gunzipBounded } from "./decompress";
import { bytesPerComponent, computeVolumeStats, decodeBinaryVoxels, validateVolumeDimensions } from "./stats";
import {
  MAX_VOLUME_DECOMPRESSED_BYTES,
  MAX_VOLUME_INPUT_BYTES,
  type AffineMatrix4x4,
  type VolumeData,
  type VolumeDataType,
  type VolumeMetadataEntry,
  type VoxelTypedArray,
} from "./types";

const MAX_NRRD_HEADER_BYTES = 1024 * 1024;

function mapNrrdType(rawType: string): VolumeDataType {
  const normalized = rawType.trim().toLowerCase().replace(/\s+/g, " ");
  switch (normalized) {
    case "signed char":
    case "int8":
    case "int8_t":
      return "int8";
    case "uchar":
    case "unsigned char":
    case "uint8":
    case "uint8_t":
      return "uint8";
    case "short":
    case "short int":
    case "signed short":
    case "signed short int":
    case "int16":
    case "int16_t":
      return "int16";
    case "ushort":
    case "unsigned short":
    case "unsigned short int":
    case "uint16":
    case "uint16_t":
      return "uint16";
    case "int":
    case "signed int":
    case "int32":
    case "int32_t":
      return "int32";
    case "uint":
    case "unsigned int":
    case "uint32":
    case "uint32_t":
      return "uint32";
    case "longlong":
    case "long long":
    case "long long int":
    case "signed long long":
    case "signed long long int":
    case "int64":
    case "int64_t":
      return "int64";
    case "ulonglong":
    case "unsigned long long":
    case "unsigned long long int":
    case "uint64":
    case "uint64_t":
      return "uint64";
    case "float":
      return "float32";
    case "double":
      return "float64";
    default:
      throw new ViewerError("invalid-file", `Unsupported NRRD data type: "${rawType}".`);
  }
}

function findHeaderEnd(bytes: Uint8Array): { readonly headerBytes: Uint8Array; readonly dataOffset: number } {
  const limit = Math.min(bytes.length, MAX_NRRD_HEADER_BYTES);
  for (let i = 0; i < limit - 1; i += 1) {
    if (bytes[i] === 0x0a && bytes[i + 1] === 0x0a) {
      return { headerBytes: bytes.subarray(0, i), dataOffset: i + 2 };
    }
    if (i + 3 < limit && bytes[i] === 0x0d && bytes[i + 1] === 0x0a && bytes[i + 2] === 0x0d && bytes[i + 3] === 0x0a) {
      return { headerBytes: bytes.subarray(0, i), dataOffset: i + 4 };
    }
  }
  // Detached .nhdr files may not have a trailing blank line
  return { headerBytes: bytes.subarray(0, limit), dataOffset: limit };
}

function parseVectorTokens(text: string): number[] | null {
  const match = /\(([^)]+)\)/.exec(text);
  if (!match) return null;
  const nums = match[1].split(",").map((part) => Number.parseFloat(part.trim()));
  return nums.every((n) => Number.isFinite(n)) ? nums : null;
}

function parseSpaceDirections(raw: string): (number[] | null)[] {
  const parts: (number[] | null)[] = [];
  const regex = /\([^)]+\)|none/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    if (match[0].toLowerCase() === "none") parts.push(null);
    else parts.push(parseVectorTokens(match[0]));
  }
  return parts;
}

function allocateAsciiVoxels(dataType: VolumeDataType, totalScalars: number): VoxelTypedArray {
  switch (dataType) {
    case "int8": return new Int8Array(totalScalars);
    case "uint8":
    case "rgb24":
    case "rgba32": return new Uint8Array(totalScalars);
    case "int16": return new Int16Array(totalScalars);
    case "uint16": return new Uint16Array(totalScalars);
    case "int32": return new Int32Array(totalScalars);
    case "uint32": return new Uint32Array(totalScalars);
    case "float32": return new Float32Array(totalScalars);
    case "float64":
    case "int64":
    case "uint64": return new Float64Array(totalScalars);
  }
}

function parseAsciiVoxels(raw: Uint8Array, dataType: VolumeDataType, totalScalars: number): VoxelTypedArray {
  const text = new TextDecoder("latin1").decode(raw);
  const tokens = text.trim().split(/[\s,]+/);
  if (tokens.length < totalScalars) {
    throw new ViewerError(
      "invalid-file",
      `NRRD ASCII voxel data is truncated (${tokens.length} values found, ${totalScalars} expected).`,
    );
  }
  const out = allocateAsciiVoxels(dataType, totalScalars);

  for (let i = 0; i < totalScalars; i += 1) {
    const num = Number(tokens[i]);
    out[i] = Number.isFinite(num) ? num : 0;
  }
  return out;
}

function skipLines(bytes: Uint8Array, lineSkip: number): Uint8Array {
  if (lineSkip <= 0) return bytes;
  let count = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0x0a) {
      count += 1;
      if (count === lineSkip) return bytes.subarray(i + 1);
    }
  }
  throw new ViewerError("invalid-file", `NRRD line skip (${lineSkip}) exceeds data length.`);
}

export async function parseNrrdBytes(
  bytes: Uint8Array<ArrayBuffer>,
  signal: AbortSignal,
  options?: { readonly relativePath?: string; readonly workspace?: WorkspaceReader },
): Promise<VolumeData> {
  if (signal.aborted) throw abortError();
  const { headerBytes, dataOffset } = findHeaderEnd(bytes);
  const headerText = new TextDecoder("latin1").decode(headerBytes);
  const lines = headerText.split(/\r?\n/);

  if (!lines[0] || !/^NRRD000[1-5]$/.test(lines[0].trim())) {
    throw new ViewerError("invalid-file", "Invalid NRRD magic header.");
  }
  const magicVersion = lines[0].trim();

  const fields = new Map<string, string>();
  const keyValues: VolumeMetadataEntry[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line || line.startsWith("#")) continue;
    const kvIdx = line.indexOf(":=");
    const colonIdx = line.indexOf(":");
    if (kvIdx !== -1 && (colonIdx === -1 || kvIdx <= colonIdx)) {
      keyValues.push({
        key: line.slice(0, kvIdx).trim(),
        value: line.slice(kvIdx + 2).trim(),
      });
    } else if (colonIdx !== -1) {
      const key = line.slice(0, colonIdx).trim().toLowerCase();
      const val = line.slice(colonIdx + 1).trim();
      fields.set(key, val);
    }
  }

  const rawType = fields.get("type");
  const rawDim = fields.get("dimension");
  const rawSizes = fields.get("sizes");
  if (!rawType || !rawDim || !rawSizes) {
    throw new ViewerError("invalid-file", "NRRD header is missing required type, dimension, or sizes field.");
  }

  const baseDataType = mapNrrdType(rawType);
  const dimension = Number.parseInt(rawDim, 10);
  const sizes = rawSizes.split(/\s+/).map((token) => Number.parseInt(token, 10));
  if (!Number.isInteger(dimension) || dimension < 2 || dimension > 4 || sizes.length !== dimension) {
    throw new ViewerError("invalid-file", `Unsupported NRRD dimension (${rawDim}) or sizes (${rawSizes}).`);
  }

  const kinds = (fields.get("kinds") ?? "").split(/\s+/).filter(Boolean).map((k) => k.toLowerCase());
  const firstKind = kinds[0] ?? "";
  const isColorFastest =
    dimension === 4 &&
    (firstKind === "rgb-color" || firstKind === "rgba-color" || firstKind === "vector") &&
    (sizes[0] === 3 || sizes[0] === 4) &&
    baseDataType === "uint8";

  let components: 1 | 3 | 4 = 1;
  let dataType: VolumeDataType = baseDataType;
  let nx: number;
  let ny: number;
  let nz: number;
  let nt = 1;
  let spatialAxisStart = 0;

  if (isColorFastest) {
    components = sizes[0] === 4 ? 4 : 3;
    dataType = components === 4 ? "rgba32" : "rgb24";
    nx = sizes[1];
    ny = sizes[2];
    nz = sizes[3];
    spatialAxisStart = 1;
  } else {
    nx = sizes[0];
    ny = sizes[1];
    nz = dimension >= 3 ? sizes[2] : 1;
    nt = dimension === 4 ? sizes[3] : 1;
  }

  const totalVoxels = validateVolumeDimensions(nx, ny, nz, nt, components);
  const totalScalars = totalVoxels * components;

  const encoding = (fields.get("encoding") ?? "raw").toLowerCase();
  const endianField = (fields.get("endian") ?? "little").toLowerCase();
  const littleEndian = endianField !== "big";
  const byteSkip = Number.parseInt(fields.get("byte skip") ?? fields.get("byteskip") ?? "0", 10) || 0;
  const lineSkip = Number.parseInt(fields.get("line skip") ?? fields.get("lineskip") ?? "0", 10) || 0;
  const dataFile = fields.get("data file") ?? fields.get("datafile");

  // Resolve payload bytes (inline or detached companion file)
  let payload: Uint8Array<ArrayBuffer>;
  if (dataFile) {
    if (!options?.workspace) {
      throw new ViewerError(
        "missing-related-file",
        `Detached NRRD header references "${dataFile}". Open the folder containing both files to view it.`,
      );
    }
    const dir = options.relativePath?.includes("/")
      ? options.relativePath.slice(0, options.relativePath.lastIndexOf("/") + 1)
      : "";
    const companionPath = `${dir}${dataFile.trim()}`;
    const companion = await options.workspace.open(companionPath, { signal });
    if (!companion) {
      throw new ViewerError("missing-related-file", `Referenced NRRD data file "${dataFile}" was not found.`);
    }
    if (companion.size > MAX_VOLUME_INPUT_BYTES) {
      throw new ViewerError(
        "resource-limit",
        `NRRD data file (${(companion.size / (1024 * 1024)).toFixed(1)} MiB) exceeds the 256 MiB limit.`,
      );
    }
    payload = await readBlob(companion, signal);
  } else {
    payload = bytes.slice(dataOffset);
  }

  if (lineSkip > 0) {
    payload = skipLines(payload, lineSkip).slice();
  }
  if (byteSkip > 0) {
    if (byteSkip > payload.byteLength) {
      throw new ViewerError("invalid-file", `NRRD byte skip (${byteSkip}) exceeds payload size.`);
    }
    payload = payload.slice(byteSkip);
  }

  let compressed = false;
  let voxels: VoxelTypedArray;

  if (encoding === "gzip" || encoding === "gz") {
    compressed = true;
    const inflated = await gunzipBounded(payload, MAX_VOLUME_DECOMPRESSED_BYTES, signal);
    const dataSlice = byteSkip === -1
      ? inflated.subarray(Math.max(0, inflated.byteLength - totalScalars * bytesPerComponent(dataType)))
      : inflated;
    voxels = decodeBinaryVoxels(dataSlice, dataType, totalScalars, littleEndian);
  } else if (encoding === "raw") {
    const dataSlice = byteSkip === -1
      ? payload.subarray(Math.max(0, payload.byteLength - totalScalars * bytesPerComponent(dataType)))
      : payload;
    voxels = decodeBinaryVoxels(dataSlice, dataType, totalScalars, littleEndian);
  } else if (encoding === "ascii" || encoding === "txt" || encoding === "text") {
    voxels = parseAsciiVoxels(payload, dataType, totalScalars);
  } else {
    throw new ViewerError("invalid-file", `Unsupported NRRD encoding: "${encoding}".`);
  }

  // Extract voxel spacings and affine matrix from space directions / spacings / space origin
  let sx = 1;
  let sy = 1;
  let sz = 1;
  let affine: AffineMatrix4x4 | undefined;

  const spacingsField = fields.get("spacings");
  if (spacingsField) {
    const parsed = spacingsField.split(/\s+/).map((v) => Number.parseFloat(v));
    const p0 = parsed[spatialAxisStart];
    const p1 = parsed[spatialAxisStart + 1];
    const p2 = parsed[spatialAxisStart + 2];
    if (Number.isFinite(p0) && p0 > 0) sx = p0;
    if (Number.isFinite(p1) && p1 > 0) sy = p1;
    if (Number.isFinite(p2) && p2 > 0) sz = p2;
  }

  const dirsField = fields.get("space directions");
  if (dirsField) {
    const dirs = parseSpaceDirections(dirsField);
    const v0 = dirs[spatialAxisStart];
    const v1 = dirs[spatialAxisStart + 1];
    const v2 = dirs[spatialAxisStart + 2];
    const norm = (v: number[] | null | undefined) =>
      v && v.length >= 3 ? Math.hypot(v[0], v[1], v[2]) : 0;
    if (norm(v0) > 0) sx = norm(v0);
    if (norm(v1) > 0) sy = norm(v1);
    if (norm(v2) > 0) sz = norm(v2);

    if (v0 && v1 && v2 && v0.length >= 3 && v1.length >= 3 && v2.length >= 3) {
      const origin = parseVectorTokens(fields.get("space origin") ?? "") ?? [0, 0, 0];
      affine = [
        v0[0], v1[0], v2[0], origin[0] ?? 0,
        v0[1], v1[1], v2[1], origin[1] ?? 0,
        v0[2], v1[2], v2[2], origin[2] ?? 0,
        0, 0, 0, 1,
      ];
    }
  }

  const spaceUnitsRaw = fields.get("space units") ?? "";
  const unitMatch = /"([^"]+)"/.exec(spaceUnitsRaw);
  const spaceUnit = unitMatch?.[1] || "mm";
  const coordinateSpace = fields.get("space");

  const stats = computeVolumeStats(voxels, components, 1, 0);

  const metadata: VolumeMetadataEntry[] = [
    { key: "Format", value: magicVersion },
    { key: "Encoding", value: encoding },
    { key: "Endianness", value: littleEndian ? "Little-endian" : "Big-endian" },
    { key: "Dimensions", value: nt > 1 ? `${nx} × ${ny} × ${nz} × ${nt}` : `${nx} × ${ny} × ${nz}` },
    { key: "Voxel Spacing", value: `${sx.toFixed(3)} × ${sy.toFixed(3)} × ${sz.toFixed(3)} ${spaceUnit}` },
    { key: "Data Type", value: `${dataType} (${rawType})` },
  ];
  if (coordinateSpace) metadata.push({ key: "Space", value: coordinateSpace });
  if (dataFile) metadata.push({ key: "Data File", value: dataFile });
  for (const kv of keyValues.slice(0, 64)) {
    metadata.push(kv);
  }

  return {
    format: "nrrd",
    compressed,
    dataType,
    components,
    dims: [nx, ny, nz],
    dimT: nt,
    spacing: [sx, sy, sz],
    spaceUnit,
    slope: 1,
    intercept: 0,
    affine,
    coordinateSpace,
    voxels,
    stats,
    metadata,
  };
}

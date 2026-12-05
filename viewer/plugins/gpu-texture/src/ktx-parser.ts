import { ViewerError } from "@anyfile/viewer-protocol";
import {
  computeSurfaceByteLength,
  GL_INTERNAL_FORMAT_MAP,
  unsupportedFormat,
  VK_FORMAT_MAP,
} from "./formats";
import {
  MAX_GPU_TEXTURE_DIMENSION,
  type GpuFormatDescriptor,
  type GpuKeyValueEntry,
  type GpuMipLevelInfo,
  type GpuSupercompression,
  type GpuTextureInfo,
} from "./types";

const KTX1_MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x31, 0x31, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const KTX2_MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];

const textDecoder = new TextDecoder("utf-8", { fatal: false });

function matchesMagic(bytes: Uint8Array, magic: readonly number[]): boolean {
  if (bytes.byteLength < magic.length) return false;
  for (let i = 0; i < magic.length; i += 1) {
    if (bytes[i] !== magic[i]) return false;
  }
  return true;
}

export function isKtx1Magic(header: Uint8Array): boolean {
  return matchesMagic(header, KTX1_MAGIC);
}

export function isKtx2Magic(header: Uint8Array): boolean {
  return matchesMagic(header, KTX2_MAGIC);
}

function parseKvdEntries(bytes: Uint8Array, littleEndian: boolean): GpuKeyValueEntry[] {
  const entries: GpuKeyValueEntry[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  while (offset + 4 <= bytes.byteLength && entries.length < 128) {
    const kvLen = view.getUint32(offset, littleEndian);
    offset += 4;
    if (kvLen === 0 || offset + kvLen > bytes.byteLength) break;
    const chunk = bytes.subarray(offset, offset + kvLen);
    const nulIdx = chunk.indexOf(0);
    if (nulIdx > 0) {
      const key = textDecoder.decode(chunk.subarray(0, nulIdx));
      const valBytes = chunk.subarray(nulIdx + 1);
      // Trim trailing NUL if present
      const trimmed =
        valBytes.length > 0 && valBytes[valBytes.length - 1] === 0
          ? valBytes.subarray(0, valBytes.length - 1)
          : valBytes;
      const printable = trimmed.every((b) => (b >= 32 && b <= 126) || b === 9 || b === 10 || b === 13 || b >= 128);
      const value = printable
        ? textDecoder.decode(trimmed)
        : `<binary ${trimmed.byteLength} bytes>`;
      entries.push({ key, value });
    }
    offset += kvLen;
    offset = (offset + 3) & ~3; // 4-byte padding
  }
  return entries;
}

export function parseKtx1Header(header: Uint8Array, fileSize: number): GpuTextureInfo {
  if (header.byteLength < 64) {
    throw new ViewerError("invalid-file", "KTX 1.1 file is too small to contain a valid header.");
  }
  if (!isKtx1Magic(header)) {
    throw new ViewerError("invalid-file", "Invalid KTX 1.1 magic signature.");
  }
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const endianRaw = view.getUint32(12, true);
  let le: boolean;
  if (endianRaw === 0x04030201) {
    le = true;
  } else if (endianRaw === 0x01020304) {
    le = false;
  } else {
    throw new ViewerError("invalid-file", "Invalid KTX 1.1 endianness marker.");
  }

  const glInternalFormat = view.getUint32(28, le);
  const glBaseInternalFormat = view.getUint32(32, le);
  const width = view.getUint32(36, le);
  const height = Math.max(1, view.getUint32(40, le));
  const depth = Math.max(1, view.getUint32(44, le));
  const arrayElements = Math.max(1, view.getUint32(48, le));
  const faces = Math.max(1, view.getUint32(52, le));
  const mipCountRaw = Math.max(1, view.getUint32(56, le));
  const bytesOfKeyValueData = view.getUint32(60, le);

  if (width === 0) {
    throw new ViewerError("invalid-file", "KTX 1.1 texture has zero width.");
  }
  if (width > MAX_GPU_TEXTURE_DIMENSION || height > MAX_GPU_TEXTURE_DIMENSION) {
    throw new ViewerError(
      "resource-limit",
      `KTX dimensions (${width}×${height}) exceed the ${MAX_GPU_TEXTURE_DIMENSION} px limit.`,
    );
  }
  if (faces !== 1 && faces !== 6) {
    throw new ViewerError("invalid-file", `Invalid KTX 1.1 face count: ${faces}.`);
  }
  if (arrayElements > 2048 || depth > 2048) {
    throw new ViewerError("resource-limit", "KTX 1.1 array size or depth exceeds safety limit.");
  }

  const dataOffset = 64 + bytesOfKeyValueData;
  if (dataOffset > fileSize) {
    throw new ViewerError("invalid-file", "KTX 1.1 key-value data exceeds file size.");
  }

  const metadata =
    bytesOfKeyValueData > 0 && header.byteLength >= Math.min(dataOffset, 64 + Math.min(bytesOfKeyValueData, 32768))
      ? parseKvdEntries(
          header.subarray(64, Math.min(header.byteLength, dataOffset)),
          le,
        )
      : [];

  const mapped = GL_INTERNAL_FORMAT_MAP[glInternalFormat] ?? GL_INTERNAL_FORMAT_MAP[glBaseInternalFormat];
  const rawFormatCode = `GL_0x${glInternalFormat.toString(16).toUpperCase()}`;
  const format: GpuFormatDescriptor =
    mapped ?? unsupportedFormat(`GL_${glInternalFormat}`, `OpenGL (${rawFormatCode})`);
  const decodable = format.decoder !== "unsupported";

  const maxMips = Math.floor(Math.log2(Math.max(width, height, depth))) + 1;
  const mipCount = Math.min(mipCountRaw, maxMips);
  const isCubemap = faces === 6;
  const isVolume = depth > 1;

  // Compute KTX1 mip offsets deterministically from pixel/block layout.
  // In KTX1 each mip level is preceded by a 4-byte imageSize field.
  // For non-array cubemaps, imageSize is the size of ONE face (each padded to 4 bytes).
  // Otherwise imageSize is the total size of all layers/faces/depths in that mip level.
  const isNonArrayCubemap = faces === 6 && view.getUint32(48, le) === 0;
  const mipLevels: GpuMipLevelInfo[] = [];
  let cursor = dataOffset;
  for (let level = 0; level < mipCount; level += 1) {
    const mw = Math.max(1, width >>> level);
    const mh = Math.max(1, height >>> level);
    const md = Math.max(1, depth >>> level);
    const sliceByteLength = computeSurfaceByteLength(mw, mh, format);
    const paddedFace = isNonArrayCubemap ? (sliceByteLength + 3) & ~3 : sliceByteLength;
    const totalLevelData = isNonArrayCubemap
      ? paddedFace * faces
      : sliceByteLength * arrayElements * faces * md;
    const levelDataStart = cursor + 4; // skip 4-byte imageSize prefix
    mipLevels.push({
      level,
      width: mw,
      height: mh,
      depth: md,
      byteOffset: levelDataStart,
      byteLength: totalLevelData,
      sliceByteLength,
      uncompressedByteLength: totalLevelData,
    });
    cursor = levelDataStart + ((totalLevelData + 3) & ~3);
  }

  if (decodable && mipLevels.length > 0) {
    const minEnd = mipLevels[0]!.byteOffset + mipLevels[0]!.sliceByteLength;
    if (fileSize < minEnd) {
      throw new ViewerError(
        "invalid-file",
        `KTX 1.1 file is truncated: expected at least ${minEnd} bytes for base mip, got ${fileSize}.`,
      );
    }
  }

  return {
    container: "ktx1",
    containerLabel: "KTX 1.1",
    width,
    height,
    depth,
    mipCount,
    faceCount: faces,
    layerCount: arrayElements,
    isCubemap,
    isVolume,
    format,
    rawFormatCode,
    supercompression: "none",
    decodable,
    unsupportedReason: decodable ? undefined : `Unsupported OpenGL format: ${rawFormatCode}`,
    premultipliedAlpha: false,
    fileSize,
    dataOffset,
    mipLevels,
    metadata,
  };
}

function mapSupercompression(scheme: number): GpuSupercompression {
  if (scheme === 0) return "none";
  if (scheme === 1) return "basislz";
  if (scheme === 2) return "zstd";
  if (scheme === 3) return "zlib";
  return "unknown";
}

function parseDfdFlags(
  header: Uint8Array,
  dfdByteOffset: number,
  dfdByteLength: number,
): { isSrgb: boolean; premultipliedAlpha: boolean } {
  if (dfdByteOffset < 80 || dfdByteLength < 28 || dfdByteOffset + 28 > header.byteLength) {
    return { isSrgb: false, premultipliedAlpha: false };
  }
  const view = new DataView(header.buffer, header.byteOffset + dfdByteOffset, 28);
  // Basic DFD block starts at offset +4; transferFunction is byte 19 (4+15), flags is byte 20 (4+16)
  const transferFunction = view.getUint8(4 + 15);
  const flags = view.getUint8(4 + 16);
  return {
    isSrgb: transferFunction === 2, // KHR_DF_TRANSFER_SRGB
    premultipliedAlpha: (flags & 0x1) !== 0, // KHR_DF_FLAG_ALPHA_PREMULTIPLIED
  };
}

export function parseKtx2Header(header: Uint8Array, fileSize: number): GpuTextureInfo {
  if (header.byteLength < 80) {
    throw new ViewerError("invalid-file", "KTX 2.0 file is too small to contain a valid header.");
  }
  if (!isKtx2Magic(header)) {
    throw new ViewerError("invalid-file", "Invalid KTX 2.0 magic signature.");
  }

  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const vkFormat = view.getUint32(12, true);
  const width = view.getUint32(20, true);
  const height = Math.max(1, view.getUint32(24, true));
  const depth = Math.max(1, view.getUint32(28, true));
  const layerCount = Math.max(1, view.getUint32(32, true));
  const faceCount = Math.max(1, view.getUint32(36, true));
  const levelCountRaw = Math.max(1, view.getUint32(40, true));
  const supercompressionScheme = view.getUint32(44, true);

  const dfdByteOffset = view.getUint32(48, true);
  const dfdByteLength = view.getUint32(52, true);
  const kvdByteOffset = view.getUint32(56, true);
  const kvdByteLength = view.getUint32(60, true);

  if (width === 0) {
    throw new ViewerError("invalid-file", "KTX 2.0 texture has zero width.");
  }
  if (width > MAX_GPU_TEXTURE_DIMENSION || height > MAX_GPU_TEXTURE_DIMENSION) {
    throw new ViewerError(
      "resource-limit",
      `KTX2 dimensions (${width}×${height}) exceed the ${MAX_GPU_TEXTURE_DIMENSION} px limit.`,
    );
  }
  if (faceCount !== 1 && faceCount !== 6) {
    throw new ViewerError("invalid-file", `Invalid KTX 2.0 face count: ${faceCount}.`);
  }
  if (layerCount > 2048 || depth > 2048 || levelCountRaw > 32) {
    throw new ViewerError("resource-limit", "KTX 2.0 level/layer/depth count exceeds safety limit.");
  }

  const levelIndexEnd = 80 + levelCountRaw * 24;
  if (header.byteLength < levelIndexEnd) {
    throw new ViewerError("invalid-file", "KTX 2.0 level index is truncated.");
  }

  const supercompression = mapSupercompression(supercompressionScheme);
  const dfd = parseDfdFlags(header, dfdByteOffset, dfdByteLength);
  const rawFormatCode = vkFormat === 0 ? "VK_FORMAT_UNDEFINED (Basis/UASTC)" : `VK_FORMAT_${vkFormat}`;

  let format: GpuFormatDescriptor;
  const mapped = VK_FORMAT_MAP[vkFormat];
  if (mapped) {
    format = dfd.isSrgb && !mapped.isSrgb ? { ...mapped, isSrgb: true } : mapped;
  } else {
    format = unsupportedFormat(`VK_${vkFormat}`, rawFormatCode);
  }

  const supercompressionSupported =
    supercompression === "none" || supercompression === "zstd" || supercompression === "zlib";
  const decodable = format.decoder !== "unsupported" && supercompressionSupported;
  let unsupportedReason: string | undefined;
  if (!supercompressionSupported) {
    unsupportedReason =
      supercompression === "basislz"
        ? "BasisLZ supercompression is metadata-only in the built-in decoder."
        : `Unsupported KTX2 supercompression scheme (${supercompressionScheme}).`;
  } else if (format.decoder === "unsupported") {
    unsupportedReason =
      vkFormat === 0
        ? "KTX2 Basis Universal / UASTC format is metadata-only in the built-in decoder."
        : `Unsupported Vulkan format: ${rawFormatCode}`;
  }

  const mipLevels: GpuMipLevelInfo[] = [];
  for (let level = 0; level < levelCountRaw; level += 1) {
    const base = 80 + level * 24;
    const byteOffset = Number(view.getBigUint64(base, true));
    const byteLength = Number(view.getBigUint64(base + 8, true));
    const uncompressedByteLength = Number(view.getBigUint64(base + 16, true));
    if (byteOffset + byteLength > fileSize) {
      throw new ViewerError(
        "invalid-file",
        `KTX 2.0 mip level ${level} range (${byteOffset}+${byteLength}) exceeds file size (${fileSize}).`,
      );
    }
    const mw = Math.max(1, width >>> level);
    const mh = Math.max(1, height >>> level);
    const md = Math.max(1, depth >>> level);
    const sliceByteLength = computeSurfaceByteLength(mw, mh, format);
    mipLevels.push({
      level,
      width: mw,
      height: mh,
      depth: md,
      byteOffset,
      byteLength,
      sliceByteLength,
      uncompressedByteLength,
    });
  }

  const metadata =
    kvdByteLength > 0 && kvdByteOffset + Math.min(kvdByteLength, 32768) <= header.byteLength
      ? parseKvdEntries(
          header.subarray(kvdByteOffset, Math.min(header.byteLength, kvdByteOffset + kvdByteLength)),
          true,
        )
      : [];

  return {
    container: "ktx2",
    containerLabel: "KTX 2.0",
    width,
    height,
    depth,
    mipCount: levelCountRaw,
    faceCount,
    layerCount,
    isCubemap: faceCount === 6,
    isVolume: depth > 1,
    format,
    rawFormatCode,
    supercompression,
    decodable,
    unsupportedReason,
    premultipliedAlpha: dfd.premultipliedAlpha,
    fileSize,
    dataOffset: mipLevels[0]?.byteOffset ?? levelIndexEnd,
    mipLevels,
    metadata,
  };
}

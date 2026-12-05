import { abortError, ViewerError } from "@anyfile/viewer-protocol";
import { unzlibSync } from "fflate";
import { decompress as decompressZstd } from "fzstd";
import { decodeBc6h } from "./decoders/bc6h";
import { decodeBc7 } from "./decoders/bc7";
import { decodeBc1, decodeBc2, decodeBc3, decodeBc4, decodeBc5 } from "./decoders/bcn";
import { decodeEtc } from "./decoders/etc";
import { decodeUncompressedHdr, decodeUncompressedLdr } from "./decoders/uncompressed";
import {
  MAX_GPU_TEXTURE_DECODE_PIXELS,
  MAX_GPU_TEXTURE_SURFACE_BYTES,
  type DecodedSurface,
  type GpuChannelMode,
  type GpuFormatDescriptor,
  type GpuTextureInfo,
  type SurfaceSelection,
} from "./types";

export type ByteRangeReader = (
  offset: number,
  length: number,
  signal: AbortSignal,
) => Promise<Uint8Array>;

function decodeRawSlice(
  bytes: Uint8Array,
  width: number,
  height: number,
  format: GpuFormatDescriptor,
): { rgba8?: Uint8ClampedArray; rgba32f?: Float32Array; isHdr: boolean } {
  if (format.decoder === "uncompressed" && format.uncompressedLayout) {
    if (format.isHdr) {
      return {
        rgba32f: decodeUncompressedHdr(bytes, width, height, format.uncompressedLayout),
        isHdr: true,
      };
    }
    return {
      rgba8: decodeUncompressedLdr(bytes, width, height, format.uncompressedLayout),
      isHdr: false,
    };
  }

  switch (format.decoder) {
    case "bc1":
      return { rgba8: decodeBc1(bytes, width, height), isHdr: false };
    case "bc2":
      return { rgba8: decodeBc2(bytes, width, height), isHdr: false };
    case "bc3":
      return { rgba8: decodeBc3(bytes, width, height), isHdr: false };
    case "bc4":
      return { rgba8: decodeBc4(bytes, width, height, format.isSigned), isHdr: false };
    case "bc5":
      return { rgba8: decodeBc5(bytes, width, height, format.isSigned), isHdr: false };
    case "bc6h":
      return { rgba32f: decodeBc6h(bytes, width, height, format.isSigned), isHdr: true };
    case "bc7":
      return { rgba8: decodeBc7(bytes, width, height), isHdr: false };
    case "etc1":
    case "etc2-rgb":
    case "etc2-rgb-a1":
    case "etc2-rgba":
    case "eac-r11":
    case "eac-rg11":
      return {
        rgba8: decodeEtc(bytes, width, height, format.decoder, format.isSigned),
        isHdr: false,
      };
    default:
      throw new ViewerError("invalid-file", `Unsupported GPU texture decoder: ${format.label}`);
  }
}

function decompressKtx2Level(
  compressed: Uint8Array,
  expectedUncompressedBytes: number,
  scheme: GpuTextureInfo["supercompression"],
): Uint8Array {
  if (expectedUncompressedBytes > MAX_GPU_TEXTURE_SURFACE_BYTES) {
    throw new ViewerError(
      "resource-limit",
      `Decompressed mip level (${(expectedUncompressedBytes / (1024 * 1024)).toFixed(1)} MiB) exceeds the 128 MiB limit.`,
    );
  }

  if (scheme === "none") return compressed;
  if (scheme === "zstd") {
    const out = decompressZstd(compressed, new Uint8Array(expectedUncompressedBytes));
    if (out.byteLength > MAX_GPU_TEXTURE_SURFACE_BYTES) {
      throw new ViewerError("resource-limit", "Zstd decompressed mip level exceeds safety limit.");
    }
    return out;
  }
  if (scheme === "zlib") {
    const out = unzlibSync(compressed, { out: new Uint8Array(expectedUncompressedBytes) });
    if (out.byteLength > MAX_GPU_TEXTURE_SURFACE_BYTES) {
      throw new ViewerError("resource-limit", "ZLIB decompressed mip level exceeds safety limit.");
    }
    return out;
  }
  throw new ViewerError("invalid-file", `Unsupported KTX2 supercompression scheme: ${scheme}.`);
}

async function readSingleSurfaceSlice(
  info: GpuTextureInfo,
  readRange: ByteRangeReader,
  mipLevel: number,
  faceIndex: number,
  layerIndex: number,
  depthIndex: number,
  signal: AbortSignal,
): Promise<{ width: number; height: number; bytes: Uint8Array }> {
  const mip = info.mipLevels[mipLevel];
  if (!mip) {
    throw new ViewerError("invalid-file", `Mip level ${mipLevel} does not exist.`);
  }
  const safeFace = Math.max(0, Math.min(faceIndex, info.faceCount - 1));
  const safeLayer = Math.max(0, Math.min(layerIndex, info.layerCount - 1));
  const safeDepth = Math.max(0, Math.min(depthIndex, mip.depth - 1));

  if (mip.width * mip.height > MAX_GPU_TEXTURE_DECODE_PIXELS) {
    throw new ViewerError(
      "resource-limit",
      `Surface resolution (${mip.width}×${mip.height}) exceeds the 64 Mi pixel limit.`,
    );
  }
  if (mip.sliceByteLength > MAX_GPU_TEXTURE_SURFACE_BYTES) {
    throw new ViewerError("resource-limit", "Surface byte size exceeds the 128 MiB limit.");
  }

  if (info.container === "dds") {
    const chainStride = info.ddsMipChainStride ?? 0;
    const mipOffsetInChain = info.ddsMipOffsets?.[mipLevel] ?? 0;
    const chainIndex = safeLayer * info.faceCount + safeFace;
    const offset =
      info.dataOffset +
      chainIndex * chainStride +
      mipOffsetInChain +
      safeDepth * mip.sliceByteLength;
    if (offset + mip.sliceByteLength > info.fileSize) {
      throw new ViewerError("invalid-file", "Requested DDS surface extends past end of file.");
    }
    const bytes = await readRange(offset, mip.sliceByteLength, signal);
    return { width: mip.width, height: mip.height, bytes };
  }

  if (info.container === "ktx1") {
    const isNonArrayCubemap = info.isCubemap && info.layerCount === 1;
    let sliceOffset: number;
    if (isNonArrayCubemap) {
      const paddedFace = (mip.sliceByteLength + 3) & ~3;
      sliceOffset = mip.byteOffset + safeFace * paddedFace;
    } else {
      const sliceIndex = (safeLayer * info.faceCount + safeFace) * mip.depth + safeDepth;
      sliceOffset = mip.byteOffset + sliceIndex * mip.sliceByteLength;
    }
    if (sliceOffset + mip.sliceByteLength > info.fileSize) {
      throw new ViewerError("invalid-file", "Requested KTX 1.1 surface extends past end of file.");
    }
    const bytes = await readRange(sliceOffset, mip.sliceByteLength, signal);
    return { width: mip.width, height: mip.height, bytes };
  }

  // KTX 2.0
  const sliceIndex = (safeLayer * info.faceCount + safeFace) * mip.depth + safeDepth;
  if (info.supercompression === "none") {
    const sliceOffset = mip.byteOffset + sliceIndex * mip.sliceByteLength;
    if (sliceOffset + mip.sliceByteLength > info.fileSize) {
      throw new ViewerError("invalid-file", "Requested KTX 2.0 surface extends past end of file.");
    }
    const bytes = await readRange(sliceOffset, mip.sliceByteLength, signal);
    return { width: mip.width, height: mip.height, bytes };
  }

  // Supercompressed KTX2: read the compressed mip level and decompress bounded
  if (mip.byteLength > MAX_GPU_TEXTURE_SURFACE_BYTES) {
    throw new ViewerError("resource-limit", "Compressed KTX2 mip level exceeds the 128 MiB limit.");
  }
  const compressed = await readRange(mip.byteOffset, mip.byteLength, signal);
  if (signal.aborted) throw abortError();
  const levelData = decompressKtx2Level(
    compressed,
    mip.uncompressedByteLength,
    info.supercompression,
  );
  const start = sliceIndex * mip.sliceByteLength;
  const end = start + mip.sliceByteLength;
  if (end > levelData.byteLength) {
    throw new ViewerError("invalid-file", "Decompressed KTX2 mip level is smaller than expected.");
  }
  return { width: mip.width, height: mip.height, bytes: levelData.subarray(start, end) };
}

// Standard horizontal 4×3 cubemap cross layout:
//        [+Y]
// [-X]   [+Z]   [+X]   [-Z]
//        [-Y]
const CUBEMAP_CROSS_POSITIONS: readonly { face: number; col: number; row: number }[] = [
  { face: 2, col: 1, row: 0 }, // +Y
  { face: 1, col: 0, row: 1 }, // -X
  { face: 4, col: 1, row: 1 }, // +Z
  { face: 0, col: 2, row: 1 }, // +X
  { face: 5, col: 3, row: 1 }, // -Z
  { face: 3, col: 1, row: 2 }, // -Y
];

export async function decodeTextureSurface(
  info: GpuTextureInfo,
  readRange: ByteRangeReader,
  selection: SurfaceSelection,
  signal: AbortSignal,
): Promise<DecodedSurface> {
  if (signal.aborted) throw abortError();
  if (!info.decodable) {
    throw new ViewerError(
      "invalid-file",
      info.unsupportedReason ?? `Format ${info.format.label} is metadata-only.`,
    );
  }

  const mipLevel = Math.max(0, Math.min(selection.mipLevel, info.mipCount - 1));
  const layerIndex = Math.max(0, Math.min(selection.layerIndex, info.layerCount - 1));
  const mip = info.mipLevels[mipLevel]!;
  const depthIndex = Math.max(0, Math.min(selection.depthIndex, mip.depth - 1));

  if (selection.cubemapCross && info.isCubemap && info.faceCount === 6) {
    const fw = mip.width;
    const fh = mip.height;
    const crossW = fw * 4;
    const crossH = fh * 3;
    if (crossW * crossH > MAX_GPU_TEXTURE_DECODE_PIXELS) {
      throw new ViewerError(
        "resource-limit",
        `Cubemap cross (${crossW}×${crossH}) exceeds the 64 Mi pixel limit.`,
      );
    }

    const isHdr = info.format.isHdr;
    const outRgba8 = isHdr ? undefined : new Uint8ClampedArray(crossW * crossH * 4);
    const outRgba32f = isHdr ? new Float32Array(crossW * crossH * 4) : undefined;

    for (const pos of CUBEMAP_CROSS_POSITIONS) {
      if (signal.aborted) throw abortError();
      const slice = await readSingleSurfaceSlice(
        info,
        readRange,
        mipLevel,
        pos.face,
        layerIndex,
        0,
        signal,
      );
      const decoded = decodeRawSlice(slice.bytes, fw, fh, info.format);
      const ox = pos.col * fw;
      const oy = pos.row * fh;

      if (isHdr && outRgba32f && decoded.rgba32f) {
        for (let y = 0; y < fh; y += 1) {
          const srcStart = y * fw * 4;
          const dstStart = ((oy + y) * crossW + ox) * 4;
          outRgba32f.set(decoded.rgba32f.subarray(srcStart, srcStart + fw * 4), dstStart);
        }
      } else if (outRgba8 && decoded.rgba8) {
        for (let y = 0; y < fh; y += 1) {
          const srcStart = y * fw * 4;
          const dstStart = ((oy + y) * crossW + ox) * 4;
          outRgba8.set(decoded.rgba8.subarray(srcStart, srcStart + fw * 4), dstStart);
        }
      }
    }

    return {
      width: crossW,
      height: crossH,
      mipLevel,
      faceIndex: 0,
      layerIndex,
      depthIndex: 0,
      isCubemapCross: true,
      isHdr,
      rgba8: outRgba8,
      rgba32f: outRgba32f,
    };
  }

  const faceIndex = Math.max(0, Math.min(selection.faceIndex, info.faceCount - 1));
  const slice = await readSingleSurfaceSlice(
    info,
    readRange,
    mipLevel,
    faceIndex,
    layerIndex,
    depthIndex,
    signal,
  );
  if (signal.aborted) throw abortError();
  const decoded = decodeRawSlice(slice.bytes, slice.width, slice.height, info.format);

  return {
    width: slice.width,
    height: slice.height,
    mipLevel,
    faceIndex,
    layerIndex,
    depthIndex,
    isCubemapCross: false,
    isHdr: decoded.isHdr,
    rgba8: decoded.rgba8,
    rgba32f: decoded.rgba32f,
  };
}

function acesToneMap(x: number): number {
  const v = Math.max(0, x);
  const a = 2.51;
  const b = 0.03;
  const c = 2.43;
  const d = 0.59;
  const e = 0.14;
  return Math.min(1, Math.max(0, (v * (a * v + b)) / (v * (c * v + d) + e)));
}

function linearToSrgbByte(v: number): number {
  const c = Math.min(1, Math.max(0, v));
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

/**
 * Converts a decoded surface (LDR RGBA8 or HDR RGBA32F) into display-ready RGBA8
 * with channel inspection mode and optional HDR exposure stops.
 */
export function renderSurfaceToRgba8(
  surface: DecodedSurface,
  channelMode: GpuChannelMode = "rgba",
  exposure = 0,
): Uint8ClampedArray {
  const pixelCount = surface.width * surface.height;
  const out = new Uint8ClampedArray(pixelCount * 4);
  const expScale = Math.pow(2, exposure);

  if (surface.isHdr && surface.rgba32f) {
    const src = surface.rgba32f;
    for (let i = 0; i < pixelCount; i += 1) {
      const o = i * 4;
      const r = linearToSrgbByte(acesToneMap((src[o] ?? 0) * expScale));
      const g = linearToSrgbByte(acesToneMap((src[o + 1] ?? 0) * expScale));
      const b = linearToSrgbByte(acesToneMap((src[o + 2] ?? 0) * expScale));
      const a = Math.round(Math.min(1, Math.max(0, src[o + 3] ?? 1)) * 255);
      applyChannel(out, o, r, g, b, a, channelMode);
    }
    return out;
  }

  const src = surface.rgba8;
  if (!src) return out;

  if (channelMode === "rgba") {
    out.set(src);
    return out;
  }

  for (let i = 0; i < pixelCount; i += 1) {
    const o = i * 4;
    applyChannel(
      out,
      o,
      src[o] ?? 0,
      src[o + 1] ?? 0,
      src[o + 2] ?? 0,
      src[o + 3] ?? 255,
      channelMode,
    );
  }
  return out;
}

function applyChannel(
  out: Uint8ClampedArray,
  o: number,
  r: number,
  g: number,
  b: number,
  a: number,
  mode: GpuChannelMode,
): void {
  switch (mode) {
    case "rgba":
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
      break;
    case "rgb":
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
      break;
    case "r":
      out[o] = r; out[o + 1] = r; out[o + 2] = r; out[o + 3] = 255;
      break;
    case "g":
      out[o] = g; out[o + 1] = g; out[o + 2] = g; out[o + 3] = 255;
      break;
    case "b":
      out[o] = b; out[o + 1] = b; out[o + 2] = b; out[o + 3] = 255;
      break;
    case "a":
      out[o] = a; out[o + 1] = a; out[o + 2] = a; out[o + 3] = 255;
      break;
    case "normal": {
      const nx = (r / 255) * 2 - 1;
      const ny = (g / 255) * 2 - 1;
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[o + 3] = 255;
      break;
    }
  }
}

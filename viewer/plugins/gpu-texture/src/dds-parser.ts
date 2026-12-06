import { ViewerError } from "@anyfile/viewer-protocol";
import {
  computeSurfaceByteLength,
  DXGI_FORMAT_MAP,
  FORMATS,
  unsupportedFormat,
} from "./formats";
import {
  MAX_GPU_TEXTURE_DIMENSION,
  type GpuFormatDescriptor,
  type GpuMipLevelInfo,
  type GpuTextureInfo,
} from "./types";

export const DDS_MAGIC = 0x20534444; // "DDS " LE
const DDS_HEADER_SIZE = 124;
const DDS_PF_SIZE = 32;
const DDS_DX10_HEADER_SIZE = 20;

const DDPF_ALPHAPIXELS = 0x1;
const DDPF_ALPHA = 0x2;
const DDPF_FOURCC = 0x4;
const DDPF_RGB = 0x40;
const DDPF_LUMINANCE = 0x20000;

const DDSCAPS2_CUBEMAP = 0x200;
const DDSCAPS2_CUBEMAP_ALLFACES = 0xfc00;
const DDSCAPS2_VOLUME = 0x200000;
const DDS_RESOURCE_MISC_TEXTURECUBE = 0x4;
const DDS_ALPHA_MODE_PREMULTIPLIED = 0x2;

const FOURCC_DX10 = 0x30315844; // "DX10"

const FOURCC_MAP: Readonly<Record<number, { format: GpuFormatDescriptor; label: string; premul?: boolean }>> = {
  0x31545844: { format: FORMATS.BC1_UNORM, label: "DXT1" },
  0x32545844: { format: FORMATS.BC2_UNORM, label: "DXT2", premul: true },
  0x33545844: { format: FORMATS.BC2_UNORM, label: "DXT3" },
  0x34545844: { format: FORMATS.BC3_UNORM, label: "DXT4", premul: true },
  0x35545844: { format: FORMATS.BC3_UNORM, label: "DXT5" },
  0x31495441: { format: FORMATS.BC4_UNORM, label: "ATI1" },
  0x55344342: { format: FORMATS.BC4_UNORM, label: "BC4U" },
  0x53344342: { format: FORMATS.BC4_SNORM, label: "BC4S" },
  0x32495441: { format: FORMATS.BC5_UNORM, label: "ATI2" },
  0x55354342: { format: FORMATS.BC5_UNORM, label: "BC5U" },
  0x53354342: { format: FORMATS.BC5_SNORM, label: "BC5S" },
  // Numeric D3DFORMAT codes stored in dwFourCC
  36: { format: FORMATS.RGBA16_UNORM, label: "D3DFMT_A16B16G16R16" },
  110: { format: FORMATS.RGBA16_SNORM, label: "D3DFMT_Q16W16V16U16" },
  111: { format: FORMATS.R16F, label: "D3DFMT_R16F" },
  112: { format: FORMATS.RG16F, label: "D3DFMT_G16R16F" },
  113: { format: FORMATS.RGBA16F, label: "D3DFMT_A16B16G16R16F" },
  114: { format: FORMATS.R32F, label: "D3DFMT_R32F" },
  115: { format: FORMATS.RG32F, label: "D3DFMT_G32R32F" },
  116: { format: FORMATS.RGBA32F, label: "D3DFMT_A32B32G32R32F" },
};

function fourCcToString(code: number): string {
  const chars = [
    code & 0xff,
    (code >>> 8) & 0xff,
    (code >>> 16) & 0xff,
    (code >>> 24) & 0xff,
  ];
  if (chars.every((c) => c >= 32 && c <= 126)) {
    return String.fromCharCode(...chars);
  }
  return `0x${(code >>> 0).toString(16).toUpperCase()}`;
}

function resolveLegacyPixelFormat(
  flags: number,
  fourCC: number,
  bitCount: number,
  rMask: number,
  gMask: number,
  bMask: number,
  aMask: number,
): { format: GpuFormatDescriptor; rawCode: string; premul: boolean } {
  if ((flags & DDPF_FOURCC) !== 0) {
    const entry = FOURCC_MAP[fourCC];
    if (entry) {
      return { format: entry.format, rawCode: entry.label, premul: entry.premul ?? false };
    }
    const name = fourCcToString(fourCC);
    return { format: unsupportedFormat(`DDS_${name}`, `DDS FourCC (${name})`), rawCode: name, premul: false };
  }

  const r = rMask >>> 0;
  const g = gMask >>> 0;
  const b = bMask >>> 0;
  const a = aMask >>> 0;

  if ((flags & DDPF_RGB) !== 0) {
    if (bitCount === 32) {
      if (r === 0x000000ff && g === 0x0000ff00 && b === 0x00ff0000) {
        return { format: FORMATS.RGBA8_UNORM, rawCode: "R8G8B8A8", premul: false };
      }
      if (r === 0x00ff0000 && g === 0x0000ff00 && b === 0x000000ff) {
        return { format: FORMATS.BGRA8_UNORM, rawCode: "B8G8R8A8", premul: false };
      }
      if (r === 0x000003ff && g === 0x000ffc00 && b === 0x3ff00000) {
        return { format: FORMATS.RGB10A2, rawCode: "R10G10B10A2", premul: false };
      }
      if (r === 0x0000ffff && g === 0xffff0000 && b === 0) {
        return { format: FORMATS.RG16_UNORM, rawCode: "G16R16", premul: false };
      }
    } else if (bitCount === 24) {
      if (r === 0x00ff0000 && g === 0x0000ff00 && b === 0x000000ff) {
        return { format: FORMATS.BGR8_UNORM, rawCode: "B8G8R8", premul: false };
      }
      if (r === 0x000000ff && g === 0x0000ff00 && b === 0x00ff0000) {
        return { format: FORMATS.RGB8_UNORM, rawCode: "R8G8B8", premul: false };
      }
    } else if (bitCount === 16) {
      if (r === 0xf800 && g === 0x07e0 && b === 0x001f) {
        return { format: FORMATS.RGB565, rawCode: "R5G6B5", premul: false };
      }
      if (r === 0x0f00 && g === 0x00f0 && b === 0x000f && a === 0xf000) {
        return { format: FORMATS.RGBA4444, rawCode: "A4R4G4B4", premul: false };
      }
      if (r === 0x7c00 && g === 0x03e0 && b === 0x001f) {
        return { format: FORMATS.RGB5A1, rawCode: "A1R5G5B5", premul: false };
      }
    }
  }

  if ((flags & DDPF_LUMINANCE) !== 0) {
    if (bitCount === 8) return { format: FORMATS.L8, rawCode: "L8", premul: false };
    if (bitCount === 16 && (flags & DDPF_ALPHAPIXELS) !== 0) {
      return { format: FORMATS.LA88, rawCode: "A8L8", premul: false };
    }
    if (bitCount === 16) return { format: FORMATS.R16_UNORM, rawCode: "L16", premul: false };
  }

  if ((flags & DDPF_ALPHA) !== 0 && bitCount === 8) {
    return { format: FORMATS.A8, rawCode: "A8", premul: false };
  }

  return {
    format: unsupportedFormat(`DDS_RAW_${bitCount}`, `DDS ${bitCount}-bit`),
    rawCode: `RGB(${bitCount}b)`,
    premul: false,
  };
}

export function isDdsMagic(header: Uint8Array): boolean {
  if (header.byteLength < 128) return false;
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  return view.getUint32(0, true) === DDS_MAGIC && view.getUint32(4, true) === DDS_HEADER_SIZE;
}

export function parseDdsHeader(header: Uint8Array, fileSize: number): GpuTextureInfo {
  if (header.byteLength < 128) {
    throw new ViewerError("invalid-file", "DDS file is too small to contain a valid header.");
  }
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (view.getUint32(0, true) !== DDS_MAGIC) {
    throw new ViewerError("invalid-file", "Invalid DDS magic signature.");
  }
  const headerSize = view.getUint32(4, true);
  if (headerSize !== DDS_HEADER_SIZE) {
    throw new ViewerError("invalid-file", `Invalid DDS header size: ${headerSize}.`);
  }

  const height = view.getUint32(12, true);
  const width = view.getUint32(16, true);
  const depthRaw = view.getUint32(24, true);
  const mipCountRaw = view.getUint32(28, true);
  const pfSize = view.getUint32(76, true);
  if (pfSize !== DDS_PF_SIZE) {
    throw new ViewerError("invalid-file", `Invalid DDS pixel format header size: ${pfSize}.`);
  }

  if (width === 0 || height === 0) {
    throw new ViewerError("invalid-file", "DDS texture has zero width or height.");
  }
  if (width > MAX_GPU_TEXTURE_DIMENSION || height > MAX_GPU_TEXTURE_DIMENSION) {
    throw new ViewerError(
      "resource-limit",
      `DDS dimensions (${width}×${height}) exceed the ${MAX_GPU_TEXTURE_DIMENSION} px limit.`,
    );
  }

  const pfFlags = view.getUint32(80, true);
  const fourCC = view.getUint32(84, true);
  const rgbBitCount = view.getUint32(88, true);
  const rMask = view.getUint32(92, true);
  const gMask = view.getUint32(96, true);
  const bMask = view.getUint32(100, true);
  const aMask = view.getUint32(104, true);
  const caps2 = view.getUint32(112, true);

  const isDx10 = (pfFlags & DDPF_FOURCC) !== 0 && fourCC === FOURCC_DX10;
  let dataOffset = 4 + DDS_HEADER_SIZE;
  let format: GpuFormatDescriptor;
  let rawFormatCode: string;
  let premultipliedAlpha = false;
  let isCubemap = (caps2 & DDSCAPS2_CUBEMAP) !== 0;
  let isVolume = (caps2 & DDSCAPS2_VOLUME) !== 0 && depthRaw > 1;
  let faceCount = 1;
  let layerCount = 1;
  const depth = isVolume ? Math.max(1, depthRaw) : 1;

  if (isDx10) {
    if (header.byteLength < dataOffset + DDS_DX10_HEADER_SIZE) {
      throw new ViewerError("invalid-file", "DDS DX10 header is truncated.");
    }
    const dxgiFormat = view.getUint32(128, true);
    const resourceDimension = view.getUint32(132, true);
    const miscFlag = view.getUint32(136, true);
    const arraySize = Math.max(1, view.getUint32(140, true));
    const miscFlags2 = view.getUint32(144, true);
    dataOffset += DDS_DX10_HEADER_SIZE;

    const mapped = DXGI_FORMAT_MAP[dxgiFormat];
    format = mapped ?? unsupportedFormat(`DXGI_${dxgiFormat}`, `DXGI_FORMAT (${dxgiFormat})`);
    rawFormatCode = `DXGI_FORMAT_${dxgiFormat}`;
    premultipliedAlpha = (miscFlags2 & 0x7) === DDS_ALPHA_MODE_PREMULTIPLIED;
    isCubemap = (miscFlag & DDS_RESOURCE_MISC_TEXTURECUBE) !== 0;
    isVolume = resourceDimension === 4 && depthRaw > 1;
    faceCount = isCubemap ? 6 : 1;
    layerCount = arraySize;
  } else {
    const resolved = resolveLegacyPixelFormat(
      pfFlags,
      fourCC,
      rgbBitCount,
      rMask,
      gMask,
      bMask,
      aMask,
    );
    format = resolved.format;
    rawFormatCode = resolved.rawCode;
    premultipliedAlpha = resolved.premul;
    if (isCubemap) {
      const faceBits = (caps2 & DDSCAPS2_CUBEMAP_ALLFACES) >>> 10;
      let count = 0;
      for (let i = 0; i < 6; i += 1) {
        if ((faceBits & (1 << i)) !== 0) count += 1;
      }
      faceCount = count > 0 ? count : 6;
    }
  }

  const maxMips = Math.floor(Math.log2(Math.max(width, height, depth))) + 1;
  const mipCount = Math.max(1, Math.min(mipCountRaw || 1, maxMips));
  if (layerCount > 2048 || depth > 2048) {
    throw new ViewerError("resource-limit", "DDS array size or volume depth exceeds safety limit.");
  }

  const mipLevels: GpuMipLevelInfo[] = [];
  const ddsMipOffsets: number[] = [];
  let chainOffset = 0;
  for (let level = 0; level < mipCount; level += 1) {
    const mw = Math.max(1, width >>> level);
    const mh = Math.max(1, height >>> level);
    const md = Math.max(1, depth >>> level);
    const sliceByteLength = computeSurfaceByteLength(mw, mh, format);
    const levelBytes = sliceByteLength * md;
    ddsMipOffsets.push(chainOffset);
    mipLevels.push({
      level,
      width: mw,
      height: mh,
      depth: md,
      byteOffset: dataOffset + chainOffset,
      byteLength: levelBytes,
      sliceByteLength,
      uncompressedByteLength: levelBytes,
    });
    chainOffset += levelBytes;
  }

  const decodable = format.decoder !== "unsupported";
  if (decodable && mipLevels.length > 0) {
    const minRequired = dataOffset + mipLevels[0]!.sliceByteLength;
    if (fileSize < minRequired) {
      throw new ViewerError(
        "invalid-file",
        `DDS file is truncated: expected at least ${minRequired} bytes for base mip, got ${fileSize}.`,
      );
    }
  }

  return {
    container: "dds",
    containerLabel: isDx10 ? "DDS (DX10)" : "DDS (DX9)",
    width,
    height,
    depth,
    mipCount,
    faceCount,
    layerCount,
    isCubemap,
    isVolume,
    format,
    rawFormatCode,
    supercompression: "none",
    decodable,
    unsupportedReason: decodable ? undefined : `Unsupported DDS format: ${rawFormatCode}`,
    premultipliedAlpha,
    fileSize,
    dataOffset,
    ddsMipChainStride: chainOffset,
    ddsMipOffsets,
    mipLevels,
    metadata: [],
  };
}

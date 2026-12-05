import type { GpuDecoderKind, GpuFormatDescriptor, UncompressedLayout } from "./types";

function uncompressed(
  id: string,
  label: string,
  layout: UncompressedLayout,
  bytesPerPixel: number,
  channels: number,
  opts?: { srgb?: boolean; hdr?: boolean; signed?: boolean },
): GpuFormatDescriptor {
  return {
    id,
    label,
    decoder: "uncompressed",
    uncompressedLayout: layout,
    blockWidth: 1,
    blockHeight: 1,
    bytesPerBlock: bytesPerPixel,
    channels,
    isSrgb: opts?.srgb ?? false,
    isHdr: opts?.hdr ?? false,
    isSigned: opts?.signed ?? false,
    compressed: false,
  };
}

function compressed(
  id: string,
  label: string,
  decoder: GpuDecoderKind,
  bytesPerBlock: number,
  channels: number,
  opts?: { srgb?: boolean; hdr?: boolean; signed?: boolean; bw?: number; bh?: number },
): GpuFormatDescriptor {
  return {
    id,
    label,
    decoder,
    blockWidth: opts?.bw ?? 4,
    blockHeight: opts?.bh ?? 4,
    bytesPerBlock,
    channels,
    isSrgb: opts?.srgb ?? false,
    isHdr: opts?.hdr ?? false,
    isSigned: opts?.signed ?? false,
    compressed: true,
  };
}

export function unsupportedFormat(id: string, label: string): GpuFormatDescriptor {
  return {
    id,
    label,
    decoder: "unsupported",
    blockWidth: 1,
    blockHeight: 1,
    bytesPerBlock: 0,
    channels: 4,
    isSrgb: false,
    isHdr: false,
    isSigned: false,
    compressed: false,
  };
}

export const FORMATS = {
  R8_UNORM: uncompressed("R8_UNORM", "R8 UNORM", "r8", 1, 1),
  R8_SNORM: uncompressed("R8_SNORM", "R8 SNORM", "r8-snorm", 1, 1, { signed: true }),
  RG8_UNORM: uncompressed("RG8_UNORM", "RG8 UNORM", "rg8", 2, 2),
  RG8_SNORM: uncompressed("RG8_SNORM", "RG8 SNORM", "rg8-snorm", 2, 2, { signed: true }),
  RGB8_UNORM: uncompressed("RGB8_UNORM", "RGB8 UNORM", "rgb8", 3, 3),
  RGB8_SRGB: uncompressed("RGB8_SRGB", "RGB8 sRGB", "rgb8", 3, 3, { srgb: true }),
  BGR8_UNORM: uncompressed("BGR8_UNORM", "BGR8 UNORM", "bgr8", 3, 3),
  RGBA8_UNORM: uncompressed("RGBA8_UNORM", "RGBA8 UNORM", "rgba8", 4, 4),
  RGBA8_SRGB: uncompressed("RGBA8_SRGB", "RGBA8 sRGB", "rgba8", 4, 4, { srgb: true }),
  RGBA8_SNORM: uncompressed("RGBA8_SNORM", "RGBA8 SNORM", "rgba8-snorm", 4, 4, { signed: true }),
  BGRA8_UNORM: uncompressed("BGRA8_UNORM", "BGRA8 UNORM", "bgra8", 4, 4),
  BGRA8_SRGB: uncompressed("BGRA8_SRGB", "BGRA8 sRGB", "bgra8", 4, 4, { srgb: true }),
  ABGR8_UNORM: uncompressed("ABGR8_UNORM", "ABGR8 UNORM", "abgr8", 4, 4),
  R16_UNORM: uncompressed("R16_UNORM", "R16 UNORM", "r16", 2, 1),
  R16_SNORM: uncompressed("R16_SNORM", "R16 SNORM", "r16-snorm", 2, 1, { signed: true }),
  RG16_UNORM: uncompressed("RG16_UNORM", "RG16 UNORM", "rg16", 4, 2),
  RG16_SNORM: uncompressed("RG16_SNORM", "RG16 SNORM", "rg16-snorm", 4, 2, { signed: true }),
  RGBA16_UNORM: uncompressed("RGBA16_UNORM", "RGBA16 UNORM", "rgba16", 8, 4),
  RGBA16_SNORM: uncompressed("RGBA16_SNORM", "RGBA16 SNORM", "rgba16-snorm", 8, 4, { signed: true }),
  R16F: uncompressed("R16F", "R16 Float", "r16f", 2, 1, { hdr: true }),
  RG16F: uncompressed("RG16F", "RG16 Float", "rg16f", 4, 2, { hdr: true }),
  RGBA16F: uncompressed("RGBA16F", "RGBA16 Float", "rgba16f", 8, 4, { hdr: true }),
  R32F: uncompressed("R32F", "R32 Float", "r32f", 4, 1, { hdr: true }),
  RG32F: uncompressed("RG32F", "RG32 Float", "rg32f", 8, 2, { hdr: true }),
  RGB32F: uncompressed("RGB32F", "RGB32 Float", "rgb32f", 12, 3, { hdr: true }),
  RGBA32F: uncompressed("RGBA32F", "RGBA32 Float", "rgba32f", 16, 4, { hdr: true }),
  RGB565: uncompressed("RGB565", "RGB565", "rgb565", 2, 3),
  RGBA4444: uncompressed("RGBA4444", "RGBA4444", "rgba4444", 2, 4),
  RGB5A1: uncompressed("RGB5A1", "RGB5A1", "rgb5a1", 2, 4),
  RGB10A2: uncompressed("RGB10A2", "RGB10A2 UNORM", "rgb10a2", 4, 4),
  R11G11B10F: uncompressed("R11G11B10F", "R11G11B10 Float", "r11g11b10f", 4, 3, { hdr: true }),
  RGB9E5: uncompressed("RGB9E5", "RGB9E5 SharedExp", "rgb9e5", 4, 3, { hdr: true }),
  L8: uncompressed("L8", "L8 Luminance", "l8", 1, 1),
  A8: uncompressed("A8", "A8 Alpha", "a8", 1, 1),
  LA88: uncompressed("LA88", "LA88 Luminance+Alpha", "la88", 2, 2),

  BC1_UNORM: compressed("BC1_UNORM", "BC1 (DXT1)", "bc1", 8, 4),
  BC1_SRGB: compressed("BC1_SRGB", "BC1 sRGB (DXT1)", "bc1", 8, 4, { srgb: true }),
  BC2_UNORM: compressed("BC2_UNORM", "BC2 (DXT3)", "bc2", 16, 4),
  BC2_SRGB: compressed("BC2_SRGB", "BC2 sRGB (DXT3)", "bc2", 16, 4, { srgb: true }),
  BC3_UNORM: compressed("BC3_UNORM", "BC3 (DXT5)", "bc3", 16, 4),
  BC3_SRGB: compressed("BC3_SRGB", "BC3 sRGB (DXT5)", "bc3", 16, 4, { srgb: true }),
  BC4_UNORM: compressed("BC4_UNORM", "BC4 UNORM (ATI1)", "bc4", 8, 1),
  BC4_SNORM: compressed("BC4_SNORM", "BC4 SNORM", "bc4", 8, 1, { signed: true }),
  BC5_UNORM: compressed("BC5_UNORM", "BC5 UNORM (ATI2)", "bc5", 16, 2),
  BC5_SNORM: compressed("BC5_SNORM", "BC5 SNORM", "bc5", 16, 2, { signed: true }),
  BC6H_UF16: compressed("BC6H_UF16", "BC6H UF16 (HDR)", "bc6h", 16, 3, { hdr: true }),
  BC6H_SF16: compressed("BC6H_SF16", "BC6H SF16 (HDR)", "bc6h", 16, 3, { hdr: true, signed: true }),
  BC7_UNORM: compressed("BC7_UNORM", "BC7 UNORM", "bc7", 16, 4),
  BC7_SRGB: compressed("BC7_SRGB", "BC7 sRGB", "bc7", 16, 4, { srgb: true }),

  ETC1_RGB8: compressed("ETC1_RGB8", "ETC1 RGB8", "etc1", 8, 3),
  ETC2_RGB8: compressed("ETC2_RGB8", "ETC2 RGB8", "etc2-rgb", 8, 3),
  ETC2_SRGB8: compressed("ETC2_SRGB8", "ETC2 sRGB8", "etc2-rgb", 8, 3, { srgb: true }),
  ETC2_RGB8_A1: compressed("ETC2_RGB8_A1", "ETC2 RGB8A1", "etc2-rgb-a1", 8, 4),
  ETC2_SRGB8_A1: compressed("ETC2_SRGB8_A1", "ETC2 sRGB8A1", "etc2-rgb-a1", 8, 4, { srgb: true }),
  ETC2_RGBA8: compressed("ETC2_RGBA8", "ETC2 RGBA8", "etc2-rgba", 16, 4),
  ETC2_SRGB8_A8: compressed("ETC2_SRGB8_A8", "ETC2 sRGB8A8", "etc2-rgba", 16, 4, { srgb: true }),
  EAC_R11_UNORM: compressed("EAC_R11_UNORM", "EAC R11 UNORM", "eac-r11", 8, 1),
  EAC_R11_SNORM: compressed("EAC_R11_SNORM", "EAC R11 SNORM", "eac-r11", 8, 1, { signed: true }),
  EAC_RG11_UNORM: compressed("EAC_RG11_UNORM", "EAC RG11 UNORM", "eac-rg11", 16, 2),
  EAC_RG11_SNORM: compressed("EAC_RG11_SNORM", "EAC RG11 SNORM", "eac-rg11", 16, 2, { signed: true }),
} as const satisfies Record<string, GpuFormatDescriptor>;

/** DXGI_FORMAT enum -> GpuFormatDescriptor */
export const DXGI_FORMAT_MAP: Readonly<Record<number, GpuFormatDescriptor>> = {
  2: FORMATS.RGBA32F,
  6: FORMATS.RGB32F,
  10: FORMATS.RGBA16F,
  11: FORMATS.RGBA16_UNORM,
  13: FORMATS.RGBA16_SNORM,
  16: FORMATS.RG32F,
  24: FORMATS.RGB10A2,
  26: FORMATS.R11G11B10F,
  28: FORMATS.RGBA8_UNORM,
  29: FORMATS.RGBA8_SRGB,
  31: FORMATS.RGBA8_SNORM,
  34: FORMATS.RG16F,
  35: FORMATS.RG16_UNORM,
  37: FORMATS.RG16_SNORM,
  41: FORMATS.R32F,
  49: FORMATS.RG8_UNORM,
  51: FORMATS.RG8_SNORM,
  54: FORMATS.R16F,
  56: FORMATS.R16_UNORM,
  58: FORMATS.R16_SNORM,
  61: FORMATS.R8_UNORM,
  63: FORMATS.R8_SNORM,
  65: FORMATS.A8,
  67: FORMATS.RGB9E5,
  71: FORMATS.BC1_UNORM,
  72: FORMATS.BC1_SRGB,
  74: FORMATS.BC2_UNORM,
  75: FORMATS.BC2_SRGB,
  77: FORMATS.BC3_UNORM,
  78: FORMATS.BC3_SRGB,
  80: FORMATS.BC4_UNORM,
  81: FORMATS.BC4_SNORM,
  83: FORMATS.BC5_UNORM,
  84: FORMATS.BC5_SNORM,
  85: FORMATS.RGB565,
  86: FORMATS.RGB5A1,
  87: FORMATS.BGRA8_UNORM,
  88: FORMATS.BGRA8_UNORM, // B8G8R8X8_UNORM
  91: FORMATS.BGRA8_SRGB,
  93: FORMATS.BGRA8_SRGB, // B8G8R8X8_UNORM_SRGB
  95: FORMATS.BC6H_UF16,
  96: FORMATS.BC6H_SF16,
  98: FORMATS.BC7_UNORM,
  99: FORMATS.BC7_SRGB,
  115: FORMATS.RGBA4444,
};

/** OpenGL internalFormat -> GpuFormatDescriptor (KTX 1.1) */
export const GL_INTERNAL_FORMAT_MAP: Readonly<Record<number, GpuFormatDescriptor>> = {
  0x1903: FORMATS.R8_UNORM, // GL_RED
  0x1906: FORMATS.A8, // GL_ALPHA
  0x1907: FORMATS.RGB8_UNORM, // GL_RGB
  0x1908: FORMATS.RGBA8_UNORM, // GL_RGBA
  0x1909: FORMATS.L8, // GL_LUMINANCE
  0x190a: FORMATS.LA88, // GL_LUMINANCE_ALPHA
  0x8051: FORMATS.RGB8_UNORM, // GL_RGB8
  0x8058: FORMATS.RGBA8_UNORM, // GL_RGBA8
  0x8059: FORMATS.RGB10A2, // GL_RGB10_A2
  0x805b: FORMATS.RGBA16_UNORM, // GL_RGBA16
  0x8227: FORMATS.RG8_UNORM, // GL_RG
  0x8229: FORMATS.R8_UNORM, // GL_R8
  0x822a: FORMATS.R16_UNORM, // GL_R16
  0x822b: FORMATS.RG8_UNORM, // GL_RG8
  0x822c: FORMATS.RG16_UNORM, // GL_RG16
  0x822d: FORMATS.R16F, // GL_R16F
  0x822e: FORMATS.R32F, // GL_R32F
  0x822f: FORMATS.RG16F, // GL_RG16F
  0x8230: FORMATS.RG32F, // GL_RG32F
  0x8814: FORMATS.RGBA32F, // GL_RGBA32F
  0x8815: FORMATS.RGB32F, // GL_RGB32F
  0x881a: FORMATS.RGBA16F, // GL_RGBA16F
  0x8c3a: FORMATS.R11G11B10F, // GL_R11F_G11F_B10F
  0x8c3d: FORMATS.RGB9E5, // GL_RGB9_E5
  0x8c41: FORMATS.RGB8_SRGB, // GL_SRGB8
  0x8c43: FORMATS.RGBA8_SRGB, // GL_SRGB8_ALPHA8
  0x8f94: FORMATS.R8_SNORM, // GL_R8_SNORM
  0x8f95: FORMATS.RG8_SNORM, // GL_RG8_SNORM
  0x8f97: FORMATS.RGBA8_SNORM, // GL_RGBA8_SNORM
  // S3TC / BC1-BC3
  0x83f0: FORMATS.BC1_UNORM, // GL_COMPRESSED_RGB_S3TC_DXT1_EXT
  0x83f1: FORMATS.BC1_UNORM, // GL_COMPRESSED_RGBA_S3TC_DXT1_EXT
  0x83f2: FORMATS.BC2_UNORM, // GL_COMPRESSED_RGBA_S3TC_DXT3_EXT
  0x83f3: FORMATS.BC3_UNORM, // GL_COMPRESSED_RGBA_S3TC_DXT5_EXT
  0x8c4c: FORMATS.BC1_SRGB, // GL_COMPRESSED_SRGB_S3TC_DXT1_EXT
  0x8c4d: FORMATS.BC1_SRGB, // GL_COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT
  0x8c4e: FORMATS.BC2_SRGB, // GL_COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT
  0x8c4f: FORMATS.BC3_SRGB, // GL_COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT
  // RGTC / BC4-BC5
  0x8dbb: FORMATS.BC4_UNORM, // GL_COMPRESSED_RED_RGTC1
  0x8dbc: FORMATS.BC4_SNORM, // GL_COMPRESSED_SIGNED_RED_RGTC1
  0x8dbd: FORMATS.BC5_UNORM, // GL_COMPRESSED_RG_RGTC2
  0x8dbe: FORMATS.BC5_SNORM, // GL_COMPRESSED_SIGNED_RG_RGTC2
  // BPTC / BC6H-BC7
  0x8e8c: FORMATS.BC7_UNORM, // GL_COMPRESSED_RGBA_BPTC_UNORM
  0x8e8d: FORMATS.BC7_SRGB, // GL_COMPRESSED_SRGB_ALPHA_BPTC_UNORM
  0x8e8e: FORMATS.BC6H_SF16, // GL_COMPRESSED_RGB_BPTC_SIGNED_FLOAT
  0x8e8f: FORMATS.BC6H_UF16, // GL_COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT
  // ETC1 / ETC2 / EAC
  0x8d64: FORMATS.ETC1_RGB8, // GL_ETC1_RGB8_OES
  0x9270: FORMATS.EAC_R11_UNORM, // GL_COMPRESSED_R11_EAC
  0x9271: FORMATS.EAC_R11_SNORM, // GL_COMPRESSED_SIGNED_R11_EAC
  0x9272: FORMATS.EAC_RG11_UNORM, // GL_COMPRESSED_RG11_EAC
  0x9273: FORMATS.EAC_RG11_SNORM, // GL_COMPRESSED_SIGNED_RG11_EAC
  0x9274: FORMATS.ETC2_RGB8, // GL_COMPRESSED_RGB8_ETC2
  0x9275: FORMATS.ETC2_SRGB8, // GL_COMPRESSED_SRGB8_ETC2
  0x9276: FORMATS.ETC2_RGB8_A1, // GL_COMPRESSED_RGB8_PUNCHTHROUGH_ALPHA1_ETC2
  0x9277: FORMATS.ETC2_SRGB8_A1, // GL_COMPRESSED_SRGB8_PUNCHTHROUGH_ALPHA1_ETC2
  0x9278: FORMATS.ETC2_RGBA8, // GL_COMPRESSED_RGBA8_ETC2_EAC
  0x9279: FORMATS.ETC2_SRGB8_A8, // GL_COMPRESSED_SRGB8_ALPHA8_ETC2_EAC
};

/** Vulkan VkFormat -> GpuFormatDescriptor (KTX 2.0) */
export const VK_FORMAT_MAP: Readonly<Record<number, GpuFormatDescriptor>> = {
  4: FORMATS.RGB565, // VK_FORMAT_R5G6B5_UNORM_PACK16
  6: FORMATS.RGB5A1, // VK_FORMAT_R5G5B5A1_UNORM_PACK16
  9: FORMATS.R8_UNORM,
  10: FORMATS.R8_SNORM,
  16: FORMATS.RG8_UNORM,
  17: FORMATS.RG8_SNORM,
  23: FORMATS.RGB8_UNORM,
  29: FORMATS.RGB8_SRGB,
  30: FORMATS.BGR8_UNORM,
  37: FORMATS.RGBA8_UNORM,
  38: FORMATS.RGBA8_SNORM,
  43: FORMATS.RGBA8_SRGB,
  44: FORMATS.BGRA8_UNORM,
  50: FORMATS.BGRA8_SRGB,
  51: FORMATS.ABGR8_UNORM,
  64: FORMATS.RGB10A2, // VK_FORMAT_A2B10G10R10_UNORM_PACK32
  70: FORMATS.R16_UNORM,
  71: FORMATS.R16_SNORM,
  76: FORMATS.R16F,
  77: FORMATS.RG16_UNORM,
  78: FORMATS.RG16_SNORM,
  83: FORMATS.RG16F,
  91: FORMATS.RGBA16_UNORM,
  92: FORMATS.RGBA16_SNORM,
  97: FORMATS.RGBA16F,
  100: FORMATS.R32F,
  103: FORMATS.RG32F,
  106: FORMATS.RGB32F,
  109: FORMATS.RGBA32F,
  122: FORMATS.R11G11B10F, // VK_FORMAT_B10G11R11_UFLOAT_PACK32
  123: FORMATS.RGB9E5, // VK_FORMAT_E5B9G9R9_UFLOAT_PACK32
  // BC1-BC7
  131: FORMATS.BC1_UNORM, // VK_FORMAT_BC1_RGB_UNORM_BLOCK
  132: FORMATS.BC1_SRGB, // VK_FORMAT_BC1_RGB_SRGB_BLOCK
  133: FORMATS.BC1_UNORM, // VK_FORMAT_BC1_RGBA_UNORM_BLOCK
  134: FORMATS.BC1_SRGB, // VK_FORMAT_BC1_RGBA_SRGB_BLOCK
  135: FORMATS.BC2_UNORM,
  136: FORMATS.BC2_SRGB,
  137: FORMATS.BC3_UNORM,
  138: FORMATS.BC3_SRGB,
  139: FORMATS.BC4_UNORM,
  140: FORMATS.BC4_SNORM,
  141: FORMATS.BC5_UNORM,
  142: FORMATS.BC5_SNORM,
  143: FORMATS.BC6H_UF16,
  144: FORMATS.BC6H_SF16,
  145: FORMATS.BC7_UNORM,
  146: FORMATS.BC7_SRGB,
  // ETC2 / EAC
  147: FORMATS.ETC2_RGB8,
  148: FORMATS.ETC2_SRGB8,
  149: FORMATS.ETC2_RGB8_A1,
  150: FORMATS.ETC2_SRGB8_A1,
  151: FORMATS.ETC2_RGBA8,
  152: FORMATS.ETC2_SRGB8_A8,
  153: FORMATS.EAC_R11_UNORM,
  154: FORMATS.EAC_R11_SNORM,
  155: FORMATS.EAC_RG11_UNORM,
  156: FORMATS.EAC_RG11_SNORM,
};

export function computeSurfaceByteLength(
  width: number,
  height: number,
  format: GpuFormatDescriptor,
): number {
  if (format.bytesPerBlock <= 0) return 0;
  const blocksX = Math.max(1, Math.ceil(width / format.blockWidth));
  const blocksY = Math.max(1, Math.ceil(height / format.blockHeight));
  return blocksX * blocksY * format.bytesPerBlock;
}

export const MAX_GPU_TEXTURE_INPUT_BYTES = 256 * 1024 * 1024;
export const MAX_GPU_TEXTURE_DECODE_PIXELS = 64 * 1024 * 1024;
export const MAX_GPU_TEXTURE_DIMENSION = 16384;
export const MAX_GPU_TEXTURE_SURFACE_BYTES = 128 * 1024 * 1024;
export const PROBE_HEADER_BYTES = 64 * 1024;

export type GpuContainerKind = "dds" | "ktx1" | "ktx2";

export type GpuSupercompression = "none" | "basislz" | "zstd" | "zlib" | "unknown";

export type GpuChannelMode = "rgba" | "rgb" | "r" | "g" | "b" | "a" | "normal";

export type GpuDecoderKind =
  | "uncompressed"
  | "bc1"
  | "bc2"
  | "bc3"
  | "bc4"
  | "bc5"
  | "bc6h"
  | "bc7"
  | "etc1"
  | "etc2-rgb"
  | "etc2-rgb-a1"
  | "etc2-rgba"
  | "eac-r11"
  | "eac-rg11"
  | "unsupported";

export type UncompressedLayout =
  | "r8"
  | "rg8"
  | "rgb8"
  | "bgr8"
  | "rgba8"
  | "bgra8"
  | "abgr8"
  | "r8-snorm"
  | "rg8-snorm"
  | "rgba8-snorm"
  | "r16"
  | "rg16"
  | "rgba16"
  | "r16-snorm"
  | "rg16-snorm"
  | "rgba16-snorm"
  | "r16f"
  | "rg16f"
  | "rgba16f"
  | "r32f"
  | "rg32f"
  | "rgb32f"
  | "rgba32f"
  | "rgb565"
  | "rgba4444"
  | "rgb5a1"
  | "rgb10a2"
  | "r11g11b10f"
  | "rgb9e5"
  | "l8"
  | "a8"
  | "la88";

export interface GpuFormatDescriptor {
  readonly id: string;
  readonly label: string;
  readonly decoder: GpuDecoderKind;
  readonly uncompressedLayout?: UncompressedLayout;
  readonly blockWidth: number;
  readonly blockHeight: number;
  readonly bytesPerBlock: number;
  readonly channels: number;
  readonly isSrgb: boolean;
  readonly isHdr: boolean;
  readonly isSigned: boolean;
  readonly compressed: boolean;
}

export interface GpuMipLevelInfo {
  readonly level: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  /** Byte offset in the file where this mip level begins (for KTX1/KTX2) or first face/layer (for DDS). */
  readonly byteOffset: number;
  /** Encoded byte length in the file for this mip level (compressed if supercompressed). */
  readonly byteLength: number;
  /** Uncompressed byte length of one 2D image slice at this mip level. */
  readonly sliceByteLength: number;
  /** Total uncompressed byte length for all layers/faces/depths in this mip level (KTX2). */
  readonly uncompressedByteLength: number;
}

export interface GpuKeyValueEntry {
  readonly key: string;
  readonly value: string;
}

export interface GpuTextureInfo {
  readonly container: GpuContainerKind;
  readonly containerLabel: string;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly mipCount: number;
  readonly faceCount: number;
  readonly layerCount: number;
  readonly isCubemap: boolean;
  readonly isVolume: boolean;
  readonly format: GpuFormatDescriptor;
  readonly rawFormatCode: string;
  readonly supercompression: GpuSupercompression;
  readonly decodable: boolean;
  readonly unsupportedReason?: string;
  readonly premultipliedAlpha: boolean;
  readonly fileSize: number;
  readonly dataOffset: number;
  /** For DDS, byte stride of one complete mip chain (all mip levels of one face/layer). */
  readonly ddsMipChainStride?: number;
  /** For DDS, exact byte offset of each mip level relative to the start of a mip chain. */
  readonly ddsMipOffsets?: readonly number[];
  readonly mipLevels: readonly GpuMipLevelInfo[];
  readonly metadata: readonly GpuKeyValueEntry[];
}

export interface DecodedSurface {
  readonly width: number;
  readonly height: number;
  readonly mipLevel: number;
  readonly faceIndex: number;
  readonly layerIndex: number;
  readonly depthIndex: number;
  readonly isCubemapCross: boolean;
  readonly isHdr: boolean;
  /** Straight-alpha RGBA8 pixels (present for LDR surfaces or tone-mapped fallback). */
  readonly rgba8?: Uint8ClampedArray;
  /** Linear RGBA32F pixels (present for HDR surfaces: BC6H, Float16, Float32, etc.). */
  readonly rgba32f?: Float32Array;
}

export interface SurfaceSelection {
  readonly mipLevel: number;
  readonly faceIndex: number;
  readonly layerIndex: number;
  readonly depthIndex: number;
  readonly cubemapCross: boolean;
}

export type GpuWorkerRequest =
  | { readonly type: "open"; readonly id: number; readonly file: File }
  | {
      readonly type: "decode";
      readonly id: number;
      readonly selection: SurfaceSelection;
    };

export type GpuWorkerResponse =
  | {
      readonly type: "opened";
      readonly id: number;
      readonly info: GpuTextureInfo;
      readonly surface?: DecodedSurface;
    }
  | {
      readonly type: "decoded";
      readonly id: number;
      readonly surface: DecodedSurface;
    }
  | {
      readonly type: "error";
      readonly id: number;
      readonly code: "invalid-file" | "resource-limit" | "unsupported-environment";
      readonly message: string;
    };

export const CUBEMAP_FACE_LABELS = ["+X", "-X", "+Y", "-Y", "+Z", "-Z"] as const;

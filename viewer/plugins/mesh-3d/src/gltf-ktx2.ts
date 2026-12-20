import { importRuntime } from "@anyfile/runtime-assets";
import type { VendorAssets } from "@anyfile/viewer-protocol";
import { THREE_VENDOR_VERSION } from "./gltf-draco";

export const BASIS_WRAPPER_VENDOR_PATH = `three/${THREE_VENDOR_VERSION}/basis/basis_transcoder.mjs`;
export const BASIS_WASM_VENDOR_PATH = `three/${THREE_VENDOR_VERSION}/basis/basis_transcoder.wasm`;

// Basis Universal cTFRGBA32 transcoder format (uncompressed 8-bit RGBA).
const BASIS_FORMAT_RGBA32 = 13;
const MAX_KTX2_DIMENSION = 8192;
const MAX_KTX2_PIXELS = 16_777_216;
const KTX2_MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];

interface BasisLevelInfo {
  width: number;
  height: number;
  origWidth: number;
  origHeight: number;
}

interface BasisKtx2File {
  isValid(): boolean;
  isUASTC(): boolean;
  isETC1S(): boolean;
  getWidth(): number;
  getHeight(): number;
  getLevels(): number;
  startTranscoding(): boolean;
  getImageLevelInfo(level: number, layer: number, face: number): BasisLevelInfo;
  getImageTranscodedSizeInBytes(level: number, layer: number, face: number, format: number): number;
  transcodeImage(
    dst: Uint8Array,
    level: number,
    layer: number,
    face: number,
    format: number,
    getAlphaForOpaqueFormats: number,
    channel0: number,
    channel1: number,
  ): boolean;
  close(): void;
  delete(): void;
}

interface BasisModule {
  initializeBasis(): void;
  KTX2File: new (data: Uint8Array) => BasisKtx2File;
}

type BasisFactory = (options: {
  locateFile?: (path: string) => string;
  wasmBinary?: Uint8Array;
}) => Promise<BasisModule>;

let cachedBasis: Promise<BasisModule> | undefined;

function browserVendorUrl(path: string): string {
  const base = typeof location !== "undefined" && location.origin && location.origin !== "null" ? location.origin : "";
  return `${base}/vendor/${path}`;
}

export function isKtx2Bytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < KTX2_MAGIC.length) return false;
  for (let i = 0; i < KTX2_MAGIC.length; i++) {
    if (bytes[i] !== KTX2_MAGIC[i]) return false;
  }
  return true;
}

export function ktx2DimensionsFromBytes(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.byteLength < 28 || !isKtx2Bytes(bytes)) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(20, true);
  const height = view.getUint32(24, true) || 1;
  if (!width || !height) return undefined;
  return { width, height };
}

export function loadBasisModule(vendor?: VendorAssets): Promise<BasisModule> {
  if (vendor) {
    return instantiateBasis(vendor);
  }
  cachedBasis ??= instantiateBasis().catch((error) => {
    cachedBasis = undefined;
    throw error;
  });
  return cachedBasis;
}

async function instantiateBasis(vendor?: VendorAssets): Promise<BasisModule> {
  const wrapperUrl = vendor ? await vendor.url(BASIS_WRAPPER_VENDOR_PATH) : browserVendorUrl(BASIS_WRAPPER_VENDOR_PATH);
  const wasmBinary = vendor ? await vendor.bytes(BASIS_WASM_VENDOR_PATH) : undefined;
  const { default: createBasis } = await importRuntime<{ default: BasisFactory }>(wrapperUrl);
  const options: Parameters<BasisFactory>[0] = wasmBinary
    ? { wasmBinary }
    : { locateFile: () => browserVendorUrl(BASIS_WASM_VENDOR_PATH) };
  const basis = await createBasis(options);
  basis.initializeBasis();
  return basis;
}

export interface DecodedKtx2Rgba {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

export async function decodeKtx2ToRgba(bytes: Uint8Array, vendor?: VendorAssets): Promise<DecodedKtx2Rgba> {
  const dims = ktx2DimensionsFromBytes(bytes);
  if (!dims) throw new Error("Invalid KTX2 header");
  if (dims.width > MAX_KTX2_DIMENSION || dims.height > MAX_KTX2_DIMENSION || dims.width * dims.height > MAX_KTX2_PIXELS) {
    throw new RangeError("KTX2 texture pixel budget");
  }

  const basis = await loadBasisModule(vendor);
  const ktx2File = new basis.KTX2File(bytes);
  try {
    if (!ktx2File.isValid()) throw new Error("Invalid or unsupported KTX2 texture");
    const width = ktx2File.getWidth();
    const height = ktx2File.getHeight();
    const levels = ktx2File.getLevels();
    if (!width || !height || !levels) throw new Error("Empty KTX2 texture");
    if (width > MAX_KTX2_DIMENSION || height > MAX_KTX2_DIMENSION || width * height > MAX_KTX2_PIXELS) {
      throw new RangeError("KTX2 texture pixel budget");
    }
    if (!ktx2File.startTranscoding()) throw new Error("KTX2 transcoding initialization failed");

    const levelInfo = ktx2File.getImageLevelInfo(0, 0, 0);
    const outWidth = levelInfo.origWidth || width;
    const outHeight = levelInfo.origHeight || height;
    const dstSize = ktx2File.getImageTranscodedSizeInBytes(0, 0, 0, BASIS_FORMAT_RGBA32);
    if (dstSize <= 0 || dstSize > MAX_KTX2_PIXELS * 4) {
      throw new RangeError("KTX2 decoded buffer budget");
    }
    const dst = new Uint8Array(dstSize);
    const ok = ktx2File.transcodeImage(dst, 0, 0, 0, BASIS_FORMAT_RGBA32, 0, -1, -1);
    if (!ok) throw new Error("KTX2 RGBA32 transcoding failed");

    // Basis outputs origWidth x origHeight for RGBA32; if padded to block dimensions, crop to orig.
    if (dstSize === outWidth * outHeight * 4) {
      return { width: outWidth, height: outHeight, data: new Uint8ClampedArray(dst.buffer, dst.byteOffset, dst.byteLength) };
    }
    const strideWidth = levelInfo.width || outWidth;
    const cropped = new Uint8ClampedArray(new ArrayBuffer(outWidth * outHeight * 4));
    for (let y = 0; y < outHeight; y++) {
      const srcStart = y * strideWidth * 4;
      cropped.set(dst.subarray(srcStart, srcStart + outWidth * 4), y * outWidth * 4);
    }
    return { width: outWidth, height: outHeight, data: cropped };
  } finally {
    ktx2File.close();
    ktx2File.delete();
  }
}

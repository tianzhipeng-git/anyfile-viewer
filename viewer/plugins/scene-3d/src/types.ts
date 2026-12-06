export type Scene3dKind = "usdz" | "usda" | "usdc" | "splat" | "spz";

export const SCENE_3D_LIMITS = {
  /** Max input size for OpenUSD / USDZ / SPLAT / SPZ files. */
  maxInputBytes: 256 * 1024 * 1024,
  /** Max entries inside a USDZ ZIP archive. */
  maxUsdzEntries: 2048,
  /** Max uncompressed size of a single entry inside USDZ. */
  maxUsdzEntryBytes: 64 * 1024 * 1024,
  /** Max total uncompressed bytes across all USDZ entries. */
  maxUsdzTotalBytes: 256 * 1024 * 1024,
  /** Max compression ratio per USDZ entry (zip-bomb guard). */
  maxUsdzCompressionRatio: 200,
  /** Max total decoded texture pixels across a USDZ scene (64M px). */
  maxTexturePixels: 64 * 1024 * 1024,
  /** Max single texture dimension. */
  maxTextureDimension: 16384,
  /** Max decompressed bytes for a gzip-compressed .spz file. */
  maxSpzDecompressedBytes: 256 * 1024 * 1024,
  /** Max Gaussian splats rendered on GPU (2M splats). */
  maxSplatCount: 2_000_000,
  /** Worker decode timeout in ms. */
  decodeTimeoutMs: 60_000,
} as const;

export interface ParsedUsdAssetMap {
  [path: string]: unknown;
}

export interface ParsedUsdTexture {
  path: string;
  mimeType: "image/png" | "image/jpeg";
  width: number;
  height: number;
  bytes: Uint8Array<ArrayBuffer>;
}

export interface ParsedUsdScene {
  kind: "usdz" | "usda" | "usdc";
  rootLayerPath: string;
  rootLayer: Record<string, unknown>;
  subLayers: Record<string, Record<string, unknown>>;
  textures: ParsedUsdTexture[];
  upAxis: "y" | "z";
  metersPerUnit: number | undefined;
  entryCount: number;
  skippedEntries: number;
}

export interface ParsedSplatCloud {
  kind: "splat" | "spz";
  /** Total splat count stored in the file. */
  totalCount: number;
  /** Number of splats decoded into GPU buffers (equals totalCount unless capped). */
  count: number;
  /** SPZ format version (1, 2, or 3), undefined for raw .splat. */
  version?: number;
  /** Spherical harmonics degree (0..3). */
  shDegree: number;
  /** SPZ antialiased flag. */
  antialiased?: boolean;
  /** World-space origin subtracted from positions for Float32 precision. */
  origin: [number, number, number];
  /** Rebased min/max bounds (centered around origin). */
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  /** World-space min/max bounds. */
  worldMin: [number, number, number];
  worldMax: [number, number, number];
  /** Rebased splat centers: Float32Array(count * 3). */
  positions: Float32Array<ArrayBuffer>;
  /** 3D covariance upper triangle A [xx, xy, xz]: Float32Array(count * 3). */
  covA: Float32Array<ArrayBuffer>;
  /** 3D covariance lower remaining B [yy, yz, zz]: Float32Array(count * 3). */
  covB: Float32Array<ArrayBuffer>;
  /** RGBA in [0, 1]: Float32Array(count * 4). */
  colors: Float32Array<ArrayBuffer>;
}

export type DecodedScene3d =
  | { type: "usd"; scene: ParsedUsdScene }
  | { type: "splat"; cloud: ParsedSplatCloud };

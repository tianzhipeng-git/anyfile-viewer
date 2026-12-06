import { USDAParser } from "three/addons/loaders/usd/USDAParser.js";
import { USDCParser } from "three/addons/loaders/usd/USDCParser.js";
import { ViewerError } from "@anyfile/viewer-protocol";
import { isUsdaHeader, isUsdCrateMagic } from "./probe";
import { SCENE_3D_LIMITS, type ParsedUsdScene, type ParsedUsdTexture } from "./types";
import { extractBoundedZip } from "./zip-reader";

function getLowercaseExtension(filename: string): string {
  const lastDot = filename.lastIndexOf(".");
  if (lastDot < 0) return "";
  const lastSlash = filename.lastIndexOf("/");
  if (lastSlash > lastDot) return "";
  return filename.slice(lastDot + 1).toLowerCase();
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Inspects PNG or JPEG header bytes to extract dimensions without full pixel decoding.
 * Returns null if the bytes are not a valid PNG or JPEG header.
 */
export function readImageDimensions(
  bytes: Uint8Array,
): { mimeType: "image/png" | "image/jpeg"; width: number; height: number } | null {
  // PNG: 8-byte signature + IHDR chunk (width at 16..19, height at 20..23)
  if (
    bytes.byteLength >= 24 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0) return { mimeType: "image/png", width, height };
    return null;
  }

  // JPEG: SOI (FF D8), scan for SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15
  if (bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 2;
    while (offset + 4 <= bytes.byteLength) {
      if (bytes[offset] !== 0xff) break;
      while (offset < bytes.byteLength && bytes[offset] === 0xff) offset += 1;
      if (offset >= bytes.byteLength) break;
      const marker = bytes[offset];
      offset += 1;
      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
      if (marker >= 0xd0 && marker <= 0xd7) continue; // RSTn
      if (offset + 2 > bytes.byteLength) break;
      const segLen = view.getUint16(offset, false);
      if (segLen < 2 || offset + segLen > bytes.byteLength) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && segLen >= 7) {
        const height = view.getUint16(offset + 3, false);
        const width = view.getUint16(offset + 5, false);
        if (width > 0 && height > 0) return { mimeType: "image/jpeg", width, height };
        return null;
      }
      offset += segLen;
    }
  }

  return null;
}

function extractStageMetadata(rootLayer: Record<string, unknown>): {
  upAxis: "y" | "z";
  metersPerUnit: number | undefined;
} {
  let upAxis: "y" | "z" = "y";
  let metersPerUnit: number | undefined;

  const specsByPath = rootLayer.specsByPath as Record<string, { fields?: Record<string, unknown> }> | undefined;
  const specs = rootLayer.specs as Record<string, { fields?: Record<string, unknown> }> | undefined;
  const fields = specsByPath?.["/"]?.fields ?? specs?.["/"]?.fields ?? rootLayer;

  const rawUp = fields.upAxis;
  if (typeof rawUp === "string") {
    const cleaned = rawUp.replace(/["']/g, "").trim().toUpperCase();
    if (cleaned === "Z") upAxis = "z";
  }

  const rawMpu = fields.metersPerUnit;
  if (typeof rawMpu === "number" && Number.isFinite(rawMpu) && rawMpu > 0) {
    metersPerUnit = rawMpu;
  } else if (typeof rawMpu === "string") {
    const parsed = Number.parseFloat(rawMpu);
    if (Number.isFinite(parsed) && parsed > 0) metersPerUnit = parsed;
  }

  return { upAxis, metersPerUnit };
}

function parseUsdLayerBytes(
  bytes: Uint8Array,
  usda: USDAParser,
  usdc: USDCParser,
  decoder: TextDecoder,
): { data: Record<string, unknown>; isCrate: boolean } {
  if (isUsdCrateMagic(bytes)) {
    try {
      const parsed = usdc.parseData(toExactArrayBuffer(bytes)) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object") {
        throw new ViewerError("invalid-file", "Empty or invalid USDC crate layer.");
      }
      return { data: parsed, isCrate: true };
    } catch (error) {
      if (error instanceof ViewerError) throw error;
      throw new ViewerError("invalid-file", "Failed to parse binary USDC crate layer.", { cause: error });
    }
  }
  if (!isUsdaHeader(bytes)) {
    throw new ViewerError("invalid-file", "Invalid OpenUSD layer header (expected #usda or PXR-USDC).");
  }
  try {
    const text = decoder.decode(bytes);
    const parsed = usda.parseData(text) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") {
      throw new ViewerError("invalid-file", "Empty or invalid USDA layer.");
    }
    return { data: parsed, isCrate: false };
  } catch (error) {
    if (error instanceof ViewerError) throw error;
    throw new ViewerError("invalid-file", "Failed to parse ASCII USDA layer.", { cause: error });
  }
}

/**
 * Pure-JS OpenUSD (.usdz / .usdc / .usda / .usd) parser.
 * Safe to run in Web Workers and Node.js with zero DOM/network dependencies.
 */
export function parseUsdBytes(
  bytes: Uint8Array,
  fileName: string,
  options?: { includeTextures?: boolean },
): ParsedUsdScene {
  if (bytes.byteLength === 0) {
    throw new ViewerError("invalid-file", "Empty USD file.");
  }
  if (bytes.byteLength > SCENE_3D_LIMITS.maxInputBytes) {
    throw new ViewerError("resource-limit", "USD file exceeds the 256 MiB input limit.");
  }

  const includeTextures = options?.includeTextures ?? true;
  const usda = new USDAParser();
  const usdc = new USDCParser();
  const decoder = new TextDecoder();

  // USDZ (ZIP archive)
  if (bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    const zip = extractBoundedZip(bytes, (name) => {
      const ext = getLowercaseExtension(name);
      if (ext === "usd" || ext === "usda" || ext === "usdc") return true;
      if (includeTextures && (ext === "png" || ext === "jpg" || ext === "jpeg")) return true;
      return false;
    });

    const rootLayerPath = zip.orderedNames[0];
    if (!rootLayerPath) {
      throw new ViewerError("invalid-file", "USDZ archive contains no files.");
    }
    const rootExt = getLowercaseExtension(rootLayerPath);
    if (rootExt !== "usd" && rootExt !== "usda" && rootExt !== "usdc") {
      throw new ViewerError(
        "invalid-file",
        `Invalid USDZ package: first entry "${rootLayerPath}" is not a USD layer.`,
      );
    }
    const rootBytes = zip.entries.get(rootLayerPath);
    if (!rootBytes) {
      throw new ViewerError("invalid-file", `Unable to read USDZ root layer "${rootLayerPath}".`);
    }

    const { data: rootLayer } = parseUsdLayerBytes(rootBytes, usda, usdc, decoder);
    const subLayers: Record<string, Record<string, unknown>> = {};
    const textures: ParsedUsdTexture[] = [];
    let totalTexturePixels = 0;

    for (const [entryPath, entryBytes] of zip.entries) {
      if (entryPath === rootLayerPath) continue;
      const ext = getLowercaseExtension(entryPath);
      if (ext === "usd" || ext === "usda" || ext === "usdc") {
        const { data } = parseUsdLayerBytes(entryBytes, usda, usdc, decoder);
        subLayers[entryPath] = data;
      } else if (includeTextures && (ext === "png" || ext === "jpg" || ext === "jpeg")) {
        const dims = readImageDimensions(entryBytes);
        if (!dims) continue;
        if (dims.width > SCENE_3D_LIMITS.maxTextureDimension || dims.height > SCENE_3D_LIMITS.maxTextureDimension) {
          continue;
        }
        const pixels = dims.width * dims.height;
        if (totalTexturePixels + pixels > SCENE_3D_LIMITS.maxTexturePixels) {
          continue;
        }
        totalTexturePixels += pixels;
        textures.push({
          path: entryPath,
          mimeType: dims.mimeType,
          width: dims.width,
          height: dims.height,
          bytes: entryBytes,
        });
      }
    }

    const { upAxis, metersPerUnit } = extractStageMetadata(rootLayer);
    return {
      kind: "usdz",
      rootLayerPath,
      rootLayer,
      subLayers,
      textures,
      upAxis,
      metersPerUnit,
      entryCount: zip.entryCount,
      skippedEntries: zip.skippedEntries,
    };
  }

  // Standalone .usdc / .usda / .usd
  const { data: rootLayer, isCrate } = parseUsdLayerBytes(bytes, usda, usdc, decoder);
  const { upAxis, metersPerUnit } = extractStageMetadata(rootLayer);
  return {
    kind: isCrate ? "usdc" : "usda",
    rootLayerPath: fileName,
    rootLayer,
    subLayers: {},
    textures: [],
    upAxis,
    metersPerUnit,
    entryCount: 1,
    skippedEntries: 0,
  };
}

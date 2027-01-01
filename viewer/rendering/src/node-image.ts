import jpeg from "jpeg-js";

import { AgentError, type RgbaImage } from "@anyfile/viewer-protocol";

import { decodePng } from "./png-decode";

/**
 * Node-side raster helpers for `./extract` `renderImage` paths: PNG/JPEG sniffing, a pixel
 * budget enforced before PNG allocation and after decoding, and RGBA8 decode.
 */

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47] as const;
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff] as const;

export function isPngBytes(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((value, index) => bytes[index] === value);
}

export function isJpegBytes(bytes: Uint8Array): boolean {
  return JPEG_SIGNATURE.every((value, index) => bytes[index] === value);
}

/** Reads the IHDR width/height without decoding pixel data; `undefined` when the bytes are not a PNG header. */
export function pngDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.byteLength < 24 || !isPngBytes(bytes)) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

export interface NodeImageBudget {
  /** Maximum `width * height`; larger images fail with `resource-limit`. */
  readonly maxPixels: number;
  readonly pluginId: string;
}

/** Rejects an empty image or one larger than the pixel budget. */
export function assertWithinPixelBudget(image: { width: number; height: number }, budget: NodeImageBudget): void {
  if (image.width < 1 || image.height < 1 || image.width * image.height > budget.maxPixels) {
    throw new AgentError("resource-limit", "The image exceeds the image pixel limit.", { pluginId: budget.pluginId });
  }
}

/** Decodes a PNG with an IHDR pre-check so an oversized header never allocates a pixel buffer. */
export function decodePngImage(bytes: Uint8Array, budget: NodeImageBudget): RgbaImage {
  const size = pngDimensions(bytes);
  if (!size || size.width < 1 || size.height < 1) {
    throw new AgentError("invalid-file", "The PNG image header is invalid.", { pluginId: budget.pluginId });
  }
  if (size.width * size.height > budget.maxPixels) {
    throw new AgentError("resource-limit", "The image exceeds the image pixel limit.", { pluginId: budget.pluginId });
  }
  try {
    const decoded = decodePng(bytes);
    return { width: decoded.width, height: decoded.height, data: decoded.rgba };
  } catch (error) {
    throw new AgentError("invalid-file", "The PNG image could not be decoded.", { pluginId: budget.pluginId, cause: error });
  }
}

/** Decodes a JPEG with a pixel ceiling passed to jpeg-js; the budget is re-checked on the result. */
export function decodeJpegImage(bytes: Uint8Array, budget: NodeImageBudget): RgbaImage {
  let decoded: { width: number; height: number; data: Uint8Array };
  try {
    decoded = jpeg.decode(bytes, {
      useTArray: true,
      formatAsRGBA: true,
      maxResolutionInMP: budget.maxPixels / 1_000_000,
      maxMemoryUsageInMB: 256,
    });
  } catch (error) {
    if (error instanceof Error && /maxMemoryUsageInMB|maxResolutionInMP/.test(error.message)) {
      throw new AgentError("resource-limit", "The image exceeds the image pixel limit.", { pluginId: budget.pluginId });
    }
    throw new AgentError("invalid-file", "The JPEG image could not be decoded.", { pluginId: budget.pluginId, cause: error });
  }
  const data = new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength);
  const image = { width: decoded.width, height: decoded.height, data };
  assertWithinPixelBudget(image, budget);
  return image;
}

/** Decodes whichever of PNG/JPEG the bytes are sniffed as; `undefined` when neither signature matches. */
export function decodeSniffedRaster(bytes: Uint8Array, budget: NodeImageBudget): RgbaImage | undefined {
  if (isPngBytes(bytes)) return decodePngImage(bytes, budget);
  if (isJpegBytes(bytes)) return decodeJpegImage(bytes, budget);
  return undefined;
}

import jpeg from "jpeg-js";
import { AgentError, abortError, downscaleRgba, type RgbaImage } from "@anyfile/viewer-protocol";
import { decodePng } from "@anyfile/viewer-rendering/png-decode";
import { COMIC_LIMITS } from "./model";

const PLUGIN_ID = "comic-book-reader";

function isPng(bytes: Uint8Array) {
  return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}

function isJpeg(bytes: Uint8Array) {
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function pngDimensions(bytes: Uint8Array) {
  if (bytes.length < 24) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** Node-side page decode for the `./extract` `renderImage` path; the browser uses `captureImage`. */
export function decodePageImage(bytes: Uint8Array, maxDimension: number, signal: AbortSignal): RgbaImage {
  if (signal.aborted) throw abortError();
  let width: number;
  let height: number;
  let data: Uint8ClampedArray;
  try {
    if (isPng(bytes)) {
      const size = pngDimensions(bytes);
      if (!size || size.width < 1 || size.height < 1) throw new Error("Invalid PNG header.");
      if (size.width * size.height > COMIC_LIMITS.pixels) {
        throw new AgentError("resource-limit", "Comic page exceeds the image pixel limit.", { pluginId: PLUGIN_ID });
      }
      const png = decodePng(bytes);
      width = png.width;
      height = png.height;
      data = png.rgba;
    } else if (isJpeg(bytes)) {
      const decoded = jpeg.decode(bytes, {
        useTArray: true,
        formatAsRGBA: true,
        maxResolutionInMP: COMIC_LIMITS.pixels / 1_000_000,
        maxMemoryUsageInMB: 256,
      });
      width = decoded.width;
      height = decoded.height;
      data = new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength);
    } else {
      throw new AgentError("unsupported-capability", "Node-side rendering supports PNG and JPEG comic pages only.", { pluginId: PLUGIN_ID });
    }
  } catch (error) {
    if (error instanceof AgentError) throw error;
    throw new AgentError("invalid-file", "The comic page image could not be decoded.", { pluginId: PLUGIN_ID, cause: error });
  }
  if (width < 1 || height < 1 || width * height > COMIC_LIMITS.pixels) {
    throw new AgentError("resource-limit", "Comic page exceeds the image pixel limit.", { pluginId: PLUGIN_ID });
  }
  return downscaleRgba({ width, height, data }, maxDimension, PLUGIN_ID);
}

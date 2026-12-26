import { AgentError, abortError, downscaleRgba, type RgbaImage } from "@anyfile/viewer-protocol";
import { decodeSniffedRaster, type NodeImageBudget } from "@anyfile/viewer-rendering/node-image";
import { COMIC_LIMITS } from "./model";

const PLUGIN_ID = "comic-book-reader";
const PAGE_BUDGET: NodeImageBudget = { maxPixels: COMIC_LIMITS.pixels, pluginId: PLUGIN_ID };

/** Node-side page decode for the `./extract` `renderImage` path; the browser uses `captureImage`. */
export function decodePageImage(bytes: Uint8Array, maxDimension: number, signal: AbortSignal): RgbaImage {
  if (signal.aborted) throw abortError();
  const image = decodeSniffedRaster(bytes, PAGE_BUDGET);
  if (!image) {
    throw new AgentError("unsupported-capability", "Node-side rendering supports PNG and JPEG comic pages only.", { pluginId: PLUGIN_ID });
  }
  return downscaleRgba(image, maxDimension, PLUGIN_ID);
}

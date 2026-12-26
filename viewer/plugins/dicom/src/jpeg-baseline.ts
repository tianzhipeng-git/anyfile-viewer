import jpeg from "jpeg-js";
import { ViewerError } from "@anyfile/viewer-protocol";
import { MAX_FRAME_PIXELS } from "./types";

const MAX_RESOLUTION_MP = Math.ceil(MAX_FRAME_PIXELS / 1_000_000);
const MAX_MEMORY_MB = 128;

const invalid = (detail = "Invalid DICOM JPEG Baseline pixel data.") => new ViewerError("invalid-file", detail);
const limit = () => new ViewerError("resource-limit", "DICOM JPEG decode exceeded resource limit.");

/**
 * Decodes an 8-bit JPEG Baseline / Extended frame (1.2.840.10008.1.2.4.50 / .51)
 * using `jpeg-js` in both Web Workers and Node without Canvas/DOM dependencies.
 * For color images (`RGB`, `YBR_FULL`, `YBR_FULL_422`), output is interleaved 8-bit RGB.
 * For grayscale images (`MONOCHROME1`, `MONOCHROME2`), output is 8-bit single-channel luminance.
 */
export function decodeJpegBaseline(
  compressed: Uint8Array,
  expectedWidth: number,
  expectedHeight: number,
  expectedSamples: number,
  photometric: string,
): Uint8Array {
  let decoded: { width: number; height: number; data: Uint8Array };
  try {
    decoded = jpeg.decode(compressed, {
      useTArray: true,
      formatAsRGBA: false,
      colorTransform: expectedSamples === 3 ? photometric !== "RGB" : undefined,
      maxResolutionInMP: MAX_RESOLUTION_MP,
      maxMemoryUsageInMB: MAX_MEMORY_MB,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("maxMemoryUsageInMB") || message.includes("maxResolutionInMP")) {
      throw limit();
    }
    throw invalid();
  }

  if (decoded.width !== expectedWidth || decoded.height !== expectedHeight) {
    throw invalid("Decoded JPEG dimensions do not match DICOM header.");
  }

  const pixels = expectedWidth * expectedHeight;
  if (expectedSamples === 1) {
    const out = new Uint8Array(pixels);
    const src = decoded.data;
    for (let i = 0; i < pixels; i++) {
      out[i] = src[i * 3];
    }
    return out;
  }
  if (expectedSamples === 3) {
    if (decoded.data.length !== pixels * 3) throw invalid();
    return decoded.data;
  }
  throw invalid("Unsupported JPEG Baseline sample configuration.");
}

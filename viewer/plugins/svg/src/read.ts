import { isViewerAbortError, readStreamBounded } from "@anyfile/viewer-protocol";

export const SVG_INPUT_LIMIT = 128 * 1024 * 1024;
export const SVG_PROBE_BYTES = 64 * 1024;

export async function readBlob(blob: Blob, signal: AbortSignal, limit = SVG_INPUT_LIMIT) {
  try {
    return await readStreamBounded(blob.stream(), limit, signal);
  } catch (error) {
    if (error instanceof RangeError) throw new RangeError("SVG input exceeds the resource limit.", { cause: error });
    throw error;
  }
}

export async function readSvgBytes(file: File, signal: AbortSignal, limit = SVG_INPUT_LIMIT) {
  if (file.size > limit) throw new RangeError("SVG input exceeds the resource limit.");
  const bytes = await readBlob(file, signal, limit);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return { bytes, compressed: false };
  if (typeof DecompressionStream === "undefined") {
    throw new TypeError("Gzip decompression is unavailable.");
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  try {
    return { bytes: await readStreamBounded(stream, limit, signal), compressed: true };
  } catch (error) {
    if (error instanceof RangeError) throw new RangeError("SVG input exceeds the resource limit.", { cause: error });
    if (isViewerAbortError(error)) throw error;
    throw new Error("Invalid SVGZ gzip stream.", { cause: error });
  }
}

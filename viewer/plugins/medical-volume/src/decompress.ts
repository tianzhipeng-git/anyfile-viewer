import {
  abortError,
  isViewerAbortError,
  readStreamBounded,
  ViewerError,
} from "@anyfile/viewer-protocol";

export function isGzipMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 8;
}

/**
 * Inflates a gzipped byte array or Blob using DecompressionStream with a strict output byte cap.
 * Throws ViewerError("resource-limit") on decompression bombs and ViewerError("invalid-file") on corrupt streams.
 */
export async function gunzipBounded(
  input: Blob | Uint8Array<ArrayBuffer>,
  maxOutputBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (signal.aborted) throw abortError();
  if (typeof DecompressionStream === "undefined") {
    throw new ViewerError(
      "unsupported-environment",
      "Gzip decompression requires DecompressionStream in this environment.",
    );
  }
  const blob = input instanceof Blob ? input : new Blob([input]);
  const stream = blob.stream().pipeThrough(
    new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>,
  );
  try {
    return await readStreamBounded(stream, maxOutputBytes, signal);
  } catch (error) {
    if (signal.aborted || isViewerAbortError(error)) throw abortError();
    if (error instanceof RangeError) {
      throw new ViewerError(
        "resource-limit",
        `Decompressed volume exceeds the ${(maxOutputBytes / (1024 * 1024)).toFixed(0)} MiB limit.`,
        { cause: error },
      );
    }
    throw new ViewerError("invalid-file", "Unable to decompress gzip volume stream.", { cause: error });
  }
}

/**
 * Inflates only the first `targetBytes` of a gzipped Blob prefix for bounded header probing.
 * Stops and cancels the decompression stream immediately once `targetBytes` have been read.
 */
export async function gunzipPrefix(
  blob: Blob,
  targetBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array | null> {
  if (signal.aborted) throw abortError();
  if (typeof DecompressionStream === "undefined") return null;

  const stream = blob.stream().pipeThrough(
    new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>,
  );
  const reader = stream.getReader();
  const out = new Uint8Array(targetBytes);
  let offset = 0;

  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });

  try {
    while (offset < targetBytes) {
      if (signal.aborted) throw abortError();
      const { done, value } = await reader.read();
      if (done) break;
      const count = Math.min(value.byteLength, targetBytes - offset);
      out.set(value.subarray(0, count), offset);
      offset += count;
    }
    return offset > 0 ? out.subarray(0, offset) : null;
  } catch (error) {
    if (signal.aborted || isViewerAbortError(error)) throw abortError();
    return null;
  } finally {
    signal.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

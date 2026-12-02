import { Unzip, UnzipInflate } from "fflate";
import { ViewerError } from "@anyfile/viewer-protocol";

/**
 * 2 KiB input slices bound worst-case single-push inflation to ~2 MiB
 * (maximum DEFLATE compression ratio is ~1032:1) while keeping loop overhead tiny.
 */
const STREAM_INPUT_CHUNK_BYTES = 2048;

interface SyncDecompressStream {
  push(chunk: Uint8Array, final?: boolean): unknown;
}

function concatChunks(chunks: readonly Uint8Array[], totalLength: number): Uint8Array {
  if (chunks.length === 1) return chunks[0]!;
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Feeds `input` through a synchronous streaming decompressor (`fflate.Inflate`,
 * `fflate.Unzlib`, or `fzstd.Decompress`) in bounded slices, aborting immediately
 * with `ViewerError("resource-limit")` if decompressed output exceeds `maxBytes`.
 */
export function decompressStreamBounded(
  createStream: (ondata: (chunk: Uint8Array) => void) => SyncDecompressStream,
  input: Uint8Array,
  maxBytes: number,
  limitMessage: string,
): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const stream = createStream((chunk) => {
    total += chunk.byteLength;
    if (total > maxBytes) {
      throw new ViewerError("resource-limit", limitMessage);
    }
    if (chunk.byteLength > 0) chunks.push(chunk);
  });

  if (input.byteLength === 0) {
    stream.push(input, true);
  } else {
    for (let offset = 0; offset < input.byteLength; offset += STREAM_INPUT_CHUNK_BYTES) {
      const end = Math.min(offset + STREAM_INPUT_CHUNK_BYTES, input.byteLength);
      stream.push(input.subarray(offset, end), end === input.byteLength);
    }
  }

  return concatChunks(chunks, total);
}

export interface UnzipBoundedOptions {
  readonly maxUncompressedBytes: number;
  readonly maxImages: number;
  readonly maxTotalImageBytes: number;
  readonly limitMessage: string;
  readonly classify: (normalizedName: string) => "required" | "image" | "skip";
}

/**
 * Streams a ZIP buffer through `fflate.Unzip` in bounded input slices, enforcing
 * uncompressed byte limits on actual inflated output (not just ZIP headers).
 */
export function unzipBounded(bytes: Uint8Array, options: UnzipBoundedOptions): Map<string, Uint8Array> {
  const { maxUncompressedBytes, maxImages, maxTotalImageBytes, limitMessage, classify } = options;
  const entries = new Map<string, Uint8Array>();
  const unzipper = new Unzip();
  unzipper.register(UnzipInflate);

  let totalUncompressed = 0;
  let declaredTotal = 0;
  let totalImageBytes = 0;
  let imageCount = 0;

  unzipper.onfile = (file) => {
    const declared = file.originalSize;
    if (declared !== undefined) {
      declaredTotal += declared;
      if (declaredTotal > maxUncompressedBytes) {
        throw new ViewerError("resource-limit", limitMessage);
      }
    }

    const name = file.name.replace(/^\/+/, "");
    const kind = classify(name);
    if (kind === "skip") return;

    if (kind === "image") {
      if (declared === 0) return;
      if (imageCount >= maxImages) return;
      if (declared !== undefined && totalImageBytes + declared > maxTotalImageBytes) return;
    }

    const chunks: Uint8Array[] = [];
    let entryBytes = 0;
    let discarded = false;

    file.ondata = (err, chunk, final) => {
      if (err) throw err;
      totalUncompressed += chunk.byteLength;
      if (totalUncompressed > maxUncompressedBytes) {
        throw new ViewerError("resource-limit", limitMessage);
      }
      entryBytes += chunk.byteLength;
      if (kind === "image" && totalImageBytes + entryBytes > maxTotalImageBytes) {
        discarded = true;
        chunks.length = 0;
      } else if (!discarded && chunk.byteLength > 0) {
        chunks.push(chunk);
      }
      if (final && !discarded) {
        if (kind === "image") {
          if (entryBytes > 0 && imageCount < maxImages) {
            imageCount += 1;
            totalImageBytes += entryBytes;
            entries.set(name, concatChunks(chunks, entryBytes));
          }
        } else {
          entries.set(name, concatChunks(chunks, entryBytes));
        }
      }
    };

    file.start();
  };

  for (let offset = 0; offset < bytes.byteLength; offset += STREAM_INPUT_CHUNK_BYTES) {
    const end = Math.min(offset + STREAM_INPUT_CHUNK_BYTES, bytes.byteLength);
    unzipper.push(bytes.subarray(offset, end), end === bytes.byteLength);
  }

  return entries;
}

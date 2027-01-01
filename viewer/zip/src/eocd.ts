import { ViewerError, abortError, readBlob, type BinarySource } from "@anyfile/viewer-protocol";

export const EOCD_SIGNATURE = 0x06054b50;
export const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
export const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;
export const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
export const ZIP64_EOCD_SIGNATURE = 0x06064b50;
export const MAX_ZIP_COMMENT_LENGTH = 0xffff;
/** End-of-central-directory is within 22 bytes + max 65535-byte comment (+ 20-byte ZIP64 locator margin) of EOF. */
export const EOCD_SEARCH_BYTES = 22 + MAX_ZIP_COMMENT_LENGTH + 20;

export interface FindEocdOptions {
  /** Require `offset + 22 + commentLength === bytes.byteLength` (default: true). */
  readonly requireExactCommentLength?: boolean;
  /** Maximum bytes from the end of `bytes` to scan (default: 22 + 65535). */
  readonly maxSearchBytes?: number;
}

/**
 * Scans backwards from the end of `bytes` for a ZIP End of Central Directory (EOCD) record.
 * Returns the byte offset within `bytes`, or `-1` if not found.
 */
export function findEocdOffset(bytes: Uint8Array, options?: FindEocdOptions): number {
  if (bytes.byteLength < 22) return -1;
  const requireExact = options?.requireExactCommentLength ?? true;
  const maxSearch = options?.maxSearchBytes ?? 22 + MAX_ZIP_COMMENT_LENGTH;
  const minOffset = Math.max(0, bytes.byteLength - maxSearch);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = bytes.byteLength - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) !== EOCD_SIGNATURE) continue;
    if (!requireExact || offset + 22 + view.getUint16(offset + 20, true) === bytes.byteLength) {
      return offset;
    }
  }
  return -1;
}

/**
 * Verifies the tail of `file` holds a ZIP EOCD signature before handing the blob to
 * `@zip.js/zip.js`, which otherwise falls back to an unbounded backward scan on malformed files.
 */
export async function hasZipEndRecord(file: Blob, signal: AbortSignal): Promise<boolean> {
  if (file.size < 22) return false;
  const offset = Math.max(0, file.size - EOCD_SEARCH_BYTES);
  const tail = await readBlob(file.slice(offset, file.size), signal);
  return findEocdOffset(tail, { requireExactCommentLength: false, maxSearchBytes: tail.byteLength }) >= 0;
}

/** Adapts a `Blob` or `File` into a `BinarySource` using bounded `slice()` reads. */
export function blobToBinarySource(blob: Blob, name = blob instanceof File ? blob.name : ""): BinarySource {
  return {
    name,
    size: blob.size,
    async read(start: number, length: number, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
      if (signal?.aborted) throw abortError();
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) || start < 0 || length < 0) {
        throw new ViewerError("invalid-file", "Invalid byte range.");
      }
      const end = Math.min(blob.size, start + length);
      if (start >= blob.size || end <= start) return new Uint8Array(0);
      return readBlob(blob.slice(start, end), signal ?? new AbortController().signal);
    },
    readSync(offset: number, target: Uint8Array): number {
      const FileReaderSyncCtor = (globalThis as { FileReaderSync?: new () => { readAsArrayBuffer(blob: Blob): ArrayBuffer } }).FileReaderSync;
      if (!FileReaderSyncCtor) {
        throw new ViewerError("unsupported-environment", "Synchronous Blob reads require FileReaderSync in a Worker.");
      }
      if (!Number.isSafeInteger(offset) || offset < 0) {
        throw new ViewerError("invalid-file", "Invalid byte range.");
      }
      const end = Math.min(blob.size, offset + target.byteLength);
      if (offset >= blob.size || end <= offset) return 0;
      const chunk = new Uint8Array(new FileReaderSyncCtor().readAsArrayBuffer(blob.slice(offset, end)));
      target.set(chunk, 0);
      return chunk.byteLength;
    },
  };
}

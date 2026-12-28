import {
  BlobReader,
  ZipReader,
  type Entry,
  type FileEntry,
} from "@zip.js/zip.js/lib/zip-core-custom.js";
import { ViewerError, abortError } from "@anyfile/viewer-protocol";

import { hasZipEndRecord } from "./eocd";

export type { Entry as ZipEntry, FileEntry as ZipFileEntry, ZipReader };

export const SUPPORTED_ZIP_METHODS = new Set([0, 8]);

export interface OpenZipReaderOptions {
  readonly strictness?: "strict" | "balanced" | "tolerant";
  readonly useCompressionStream?: boolean;
  /** Verify the tail holds a ZIP EOCD signature before opening `@zip.js/zip.js` (default: true). */
  readonly checkEocd?: boolean;
  readonly onMissingEocd?: () => Error;
}

export interface ReadZipEntryOptions {
  readonly checkSignature?: boolean;
  readonly useCompressionStream?: boolean;
  /** Reject if decompressed byte count exceeds `entry.uncompressedSize` as well as `limit`. */
  readonly strictUncompressedSize?: boolean;
  readonly onLimitExceeded?: () => Error;
}

export interface ReadZipEntryTextOptions extends ReadZipEntryOptions {
  /** Sniff UTF-16LE/BE BOM or `<` XML lead bytes (default: false -> UTF-8). */
  readonly detectUtf16?: boolean;
  /** Throw on invalid UTF-8 sequences when decoding UTF-8 (default: false). */
  readonly fatalUtf8?: boolean;
}

export function isZipFileEntry(entry: Entry): entry is FileEntry {
  return !entry.directory;
}

/**
 * Opens a `@zip.js/zip.js` `ZipReader` over `blob` with workers disabled and an optional
 * pre-flight EOCD tail check (preventing unbounded backward scans on malformed blobs).
 */
export async function openZipReader(
  blob: Blob,
  signal: AbortSignal,
  options?: OpenZipReaderOptions,
): Promise<ZipReader<unknown>> {
  if (signal.aborted) throw abortError();
  if (options?.checkEocd !== false && !(await hasZipEndRecord(blob, signal))) {
    throw options?.onMissingEocd?.() ?? new ViewerError("invalid-file", "Missing ZIP end of central directory.");
  }
  return new ZipReader(new BlobReader(blob), {
    useWebWorkers: false,
    useCompressionStream: options?.useCompressionStream ?? true,
    ...(options?.strictness ? { strictness: options.strictness } : {}),
  });
}

function concatTwo(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.byteLength + b.byteLength);
  out.set(a, 0);
  out.set(b, a.byteLength);
  return out;
}

/**
 * Streams a ZIP entry through a bounded `WritableStream`, aborting immediately if actual
 * decompressed output exceeds `limit` (defeating forged `uncompressedSize` / zip bombs).
 */
export async function readZipEntryChunks(
  entry: FileEntry,
  limit: number,
  signal: AbortSignal,
  options?: ReadZipEntryOptions,
): Promise<Uint8Array<ArrayBuffer>[]> {
  if (signal.aborted) throw abortError();
  const limitError = () =>
    options?.onLimitExceeded?.() ?? new ViewerError("resource-limit", "ZIP entry exceeds the limit.");
  if (entry.uncompressedSize > limit) throw limitError();

  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  const strictSize = options?.strictUncompressedSize === true;
  const output = new WritableStream<Uint8Array>({
    write(chunk) {
      if (signal.aborted) throw abortError();
      total += chunk.byteLength;
      if (total > limit || (strictSize && total > entry.uncompressedSize)) {
        throw limitError();
      }
      const copy = new Uint8Array(chunk.byteLength);
      copy.set(chunk);
      chunks.push(copy);
    },
  });
  await entry.getData(output, {
    signal,
    ...(options?.checkSignature ? { checkSignature: true } : {}),
    useWebWorkers: false,
    useCompressionStream: options?.useCompressionStream ?? true,
  });
  if (signal.aborted) throw abortError();
  return chunks;
}

/** Reads a ZIP entry into a single bounded `Uint8Array<ArrayBuffer>`. */
export async function readZipEntryBytes(
  entry: FileEntry,
  limit: number,
  signal: AbortSignal,
  options?: ReadZipEntryOptions,
): Promise<Uint8Array<ArrayBuffer>> {
  const chunks = await readZipEntryChunks(entry, limit, signal, options);
  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0]!;
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Reads a ZIP entry into a bounded `Blob`. */
export async function readZipEntryBlob(
  entry: FileEntry,
  limit: number,
  signal: AbortSignal,
  type = "application/octet-stream",
  options?: ReadZipEntryOptions,
): Promise<Blob> {
  const chunks = await readZipEntryChunks(entry, limit, signal, options);
  return new Blob(chunks, { type });
}

/**
 * Streams and decodes one or more ZIP entries (e.g. interleaved OPC `.piece` entries) into
 * a string without materializing a full raw byte buffer copy.
 */
export async function readZipEntryText(
  entryOrEntries: FileEntry | readonly FileEntry[],
  limit: number,
  signal: AbortSignal,
  options?: ReadZipEntryTextOptions,
): Promise<string> {
  if (signal.aborted) throw abortError();
  const entries = Array.isArray(entryOrEntries) ? entryOrEntries : [entryOrEntries];
  const limitError = () =>
    options?.onLimitExceeded?.() ?? new ViewerError("resource-limit", "ZIP entry exceeds the limit.");
  let declaredTotal = 0;
  for (const entry of entries) declaredTotal += entry.uncompressedSize;
  if (declaredTotal > limit) throw limitError();

  const detectUtf16 = options?.detectUtf16 === true;
  const fatalUtf8 = options?.fatalUtf8 === true;
  const strictSize = options?.strictUncompressedSize === true;
  let total = 0;
  let decoder: TextDecoder | undefined = detectUtf16 ? undefined : new TextDecoder("utf-8", { fatal: fatalUtf8 });
  let pending: Uint8Array | undefined;
  const parts: string[] = [];

  const feed = (chunk: Uint8Array) => {
    if (!decoder) {
      const combined = pending ? concatTwo(pending, chunk) : chunk;
      if (combined.byteLength < 2) {
        pending = combined.slice();
        return;
      }
      pending = undefined;
      if (combined[0] === 0xff && combined[1] === 0xfe) {
        decoder = new TextDecoder("utf-16le");
        parts.push(decoder.decode(combined.subarray(2), { stream: true }));
        return;
      }
      if (combined[0] === 0xfe && combined[1] === 0xff) {
        decoder = new TextDecoder("utf-16be");
        parts.push(decoder.decode(combined.subarray(2), { stream: true }));
        return;
      }
      if (combined[0] === 0x3c && combined[1] === 0x00) {
        decoder = new TextDecoder("utf-16le");
        parts.push(decoder.decode(combined, { stream: true }));
        return;
      }
      if (combined[0] === 0x00 && combined[1] === 0x3c) {
        decoder = new TextDecoder("utf-16be");
        parts.push(decoder.decode(combined, { stream: true }));
        return;
      }
      decoder = new TextDecoder("utf-8", { fatal: fatalUtf8 });
      parts.push(decoder.decode(combined, { stream: true }));
      return;
    }
    parts.push(decoder.decode(chunk, { stream: true }));
  };

  for (const entry of entries) {
    let entryBytes = 0;
    const output = new WritableStream<Uint8Array>({
      write(chunk) {
        if (signal.aborted) throw abortError();
        total += chunk.byteLength;
        entryBytes += chunk.byteLength;
        if (total > limit || (strictSize && entryBytes > entry.uncompressedSize)) {
          throw limitError();
        }
        if (chunk.byteLength > 0) feed(chunk);
      },
    });
    await entry.getData(output, {
      signal,
      ...(options?.checkSignature ? { checkSignature: true } : {}),
      useWebWorkers: false,
      useCompressionStream: options?.useCompressionStream ?? true,
    });
    if (signal.aborted) throw abortError();
  }

  if (pending) return new TextDecoder("utf-8", { fatal: fatalUtf8 }).decode(pending);
  if (decoder) parts.push(decoder.decode());
  return parts.join("");
}

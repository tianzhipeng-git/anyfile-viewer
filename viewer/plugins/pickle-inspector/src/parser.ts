import { FileByteSource, type ByteSource } from "@anyfile/dev-binary-core";
import { ViewerError, abortError } from "@anyfile/viewer-protocol";
import { BlobReader, ZipReader, type FileEntry } from "@zip.js/zip.js/lib/zip-core-custom.js";

import {
  MAX_ARCHIVE_ENTRIES,
  MAX_ARCHIVE_ENTRY_BYTES,
  MAX_PICKLE_BYTES,
  scanPickleBytes,
  type PickleArchiveEntry,
  type PickleDocument,
} from "./scanner";

export {
  MAX_ARCHIVE_ENTRIES,
  MAX_ARCHIVE_ENTRY_BYTES,
  MAX_PICKLE_BYTES,
  MAX_PICKLE_OPCODES,
  isSuspiciousGlobal,
  scanPickleBytes,
  type PickleArchiveEntry,
  type PickleContainer,
  type PickleDocument,
  type PickleGlobal,
  type PickleGlobalReference,
  type PickleOpcode,
} from "./scanner";

function bytesSource(bytes: Uint8Array): ByteSource {
  return { size: bytes.byteLength, async read(start, length) { return bytes.slice(start, start + length); } };
}

async function readEntryBytes(entry: FileEntry, signal: AbortSignal): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const output = new WritableStream<Uint8Array>({
    write(chunk) {
      total += chunk.byteLength;
      if (total > MAX_ARCHIVE_ENTRY_BYTES) throw new ViewerError("resource-limit", "The pickled archive entry exceeds the 64 MiB limit.");
      const copy = new Uint8Array(chunk.byteLength);
      copy.set(chunk);
      chunks.push(copy);
    },
  });
  await entry.getData(output, { signal });
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function readZipCheckpoint(file: Blob, signal: AbortSignal): Promise<PickleDocument> {
  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false, useCompressionStream: true });
  try {
    const entries: PickleArchiveEntry[] = [];
    let entryCount = 0;
    let pickleEntry: FileEntry | undefined;
    for await (const entry of reader.getEntriesGenerator()) {
      if (signal.aborted) throw abortError();
      entryCount += 1;
      if (entry.directory) continue;
      if (entries.length < MAX_ARCHIVE_ENTRIES) {
        entries.push({ name: entry.filename, size: entry.uncompressedSize, compressedSize: entry.compressedSize });
      }
      if (!pickleEntry && /(^|\/)data\.pkl$/i.test(entry.filename)) pickleEntry = entry;
    }
    if (!pickleEntry) throw new ViewerError("invalid-file", "The ZIP archive does not contain a data.pkl entry.");
    if (pickleEntry.uncompressedSize > MAX_ARCHIVE_ENTRY_BYTES) {
      throw new ViewerError("resource-limit", "The pickled archive entry exceeds the 64 MiB limit.");
    }
    const document = await scanPickleBytes(bytesSource(await readEntryBytes(pickleEntry, signal)), signal);
    return {
      ...document,
      container: "zip-checkpoint",
      archivePath: pickleEntry.filename,
      archiveEntries: entries,
      archiveEntryCount: entryCount,
    };
  } catch (error) {
    if (error instanceof ViewerError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ViewerError("invalid-file", "The ZIP checkpoint could not be read.", { cause: error });
  } finally {
    await reader.close().catch(() => undefined);
  }
}

/** Reads a pickle stream or a ZIP checkpoint whose `data.pkl` is pickled. */
export async function loadPickleDocument(file: File, signal: AbortSignal): Promise<PickleDocument> {
  if (signal.aborted) throw abortError();
  if (file.size === 0) throw new ViewerError("invalid-file", "The file is empty.");
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (signal.aborted) throw abortError();
  if (head.length >= 2 && head[0] === 0x50 && head[1] === 0x4b) return readZipCheckpoint(file, signal);
  if (file.size > MAX_PICKLE_BYTES) throw new ViewerError("resource-limit", "The pickle exceeds the 256 MiB limit.");
  return scanPickleBytes(new FileByteSource(file, signal), signal);
}

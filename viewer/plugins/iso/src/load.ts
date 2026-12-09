import { abortError, type BinarySource } from "@anyfile/viewer-protocol";

import { readIsoImage, type IsoImage, type IsoReader } from "./iso9660";

/** Adapts a lazy `File.slice()`/`Blob.slice()` handle to the sector reader. */
export function blobReader(blob: Blob, signal: AbortSignal): IsoReader {
  return async (offset, length) => {
    if (signal.aborted) throw abortError();
    const end = Math.min(offset + length, blob.size);
    if (end <= offset) return new Uint8Array();
    return new Uint8Array(await blob.slice(offset, end).arrayBuffer());
  };
}

/** Adapts an Agent `BinarySource` (async range read) to the sector reader. */
export function sourceReader(source: BinarySource, signal: AbortSignal): IsoReader {
  return async (offset, length) => {
    if (signal.aborted) throw abortError();
    const end = Math.min(offset + length, source.size);
    if (end <= offset) return new Uint8Array();
    return source.read(offset, end - offset, signal);
  };
}

export async function loadIso(reader: IsoReader, size: number, signal: AbortSignal): Promise<IsoImage> {
  return readIsoImage(reader, size, signal);
}

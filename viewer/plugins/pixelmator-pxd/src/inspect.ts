import { abortError } from "@anyfile/viewer-protocol";
import { CENTRAL_DIRECTORY_SIGNATURE, MAX_ZIP_COMMENT_LENGTH, findEocdOffset } from "@anyfile/viewer-zip/eocd";
const DEFAULT_MAX_DIRECTORY_BYTES = 1024 * 1024;
const MAX_ENTRIES = 10_000;

const previewNames = new Set([
  "QuickLook/Thumbnail.webp",
  "QuickLook/Thumbnail.png",
  "QuickLook/Thumbnail.jpg",
  "QuickLook/Thumbnail.jpeg",
  "QuickLook/Thumbnail.tiff",
  "QuickLook/Thumbnail.tif",
]);

export type PxdInspection = {
  readonly hasMetadata: boolean;
  readonly previewName?: string;
  readonly zip64: boolean;
  readonly limitExceeded?: boolean;
};

export interface InspectPxdOptions {
  readonly maxDirectoryBytes?: number;
}

async function read(file: File, start: number, end: number, signal: AbortSignal) {
  if (signal.aborted) throw abortError();
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return new Uint8Array(await Promise.race([file.slice(start, end).arrayBuffer(), aborted]));
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export async function inspectPxd(
  file: File,
  signal: AbortSignal,
  options?: InspectPxdOptions,
): Promise<PxdInspection | undefined> {
  const maxDirectoryBytes = options?.maxDirectoryBytes ?? DEFAULT_MAX_DIRECTORY_BYTES;
  if (file.size < 22) return undefined;
  const tailStart = Math.max(0, file.size - 22 - MAX_ZIP_COMMENT_LENGTH);
  const tail = await read(file, tailStart, file.size, signal);
  const eocdOffset = findEocdOffset(tail);
  if (eocdOffset < 0) return undefined;

  const eocd = new DataView(tail.buffer, tail.byteOffset + eocdOffset, 22);
  const entryCount = eocd.getUint16(10, true);
  const directorySize = eocd.getUint32(12, true);
  const directoryOffset = eocd.getUint32(16, true);
  const zip64 = entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff;
  if (zip64) return { hasMetadata: false, zip64: true };
  if (!Number.isSafeInteger(directoryOffset + directorySize) || directoryOffset + directorySize > file.size) {
    return undefined;
  }
  if (entryCount > MAX_ENTRIES || directorySize > maxDirectoryBytes) {
    return { hasMetadata: false, zip64: false, limitExceeded: true };
  }

  const directory = await read(file, directoryOffset, directoryOffset + directorySize, signal);
  const view = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let offset = 0;
  let hasMetadata = false;
  let previewName: string | undefined;
  for (let index = 0; index < entryCount; index += 1) {
    if (signal.aborted) throw abortError();
    if (offset + 46 > directory.length || view.getUint32(offset, true) !== CENTRAL_DIRECTORY_SIGNATURE) return undefined;
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const end = offset + 46 + nameLength + extraLength + commentLength;
    if (end > directory.length) return undefined;
    let name: string;
    try {
      name = decoder.decode(directory.subarray(offset + 46, offset + 46 + nameLength));
    } catch {
      return undefined;
    }
    hasMetadata ||= name === "metadata.info";
    if (!previewName && previewNames.has(name)) previewName = name;
    offset = end;
  }
  if (offset !== directory.length) return undefined;
  return { hasMetadata, previewName, zip64: false };
}

export function isPxdPreviewName(name: string) {
  return previewNames.has(name);
}

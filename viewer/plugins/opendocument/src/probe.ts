import { readBookZipCatalog } from "@anyfile/archive-metadata-viewer/zip-catalog";
import {
  abortError,
  isViewerAbortError,
  readBlob,
  type ProbeViewerContext,
  type ViewerSupportLevel,
} from "@anyfile/viewer-protocol";

const ODF_MIME_PREFIX = "application/vnd.oasis.opendocument.";
const ODT_MIME_PREFIX = "application/vnd.oasis.opendocument.text";
const ODP_MIME_PREFIX = "application/vnd.oasis.opendocument.presentation";
const HEADER_PROBE_BYTES = 160;

function readLeadingMimetype(head: Uint8Array): string | null {
  if (head.length < 38) return null;
  if (head[0] !== 0x50 || head[1] !== 0x4b || head[2] !== 0x03 || head[3] !== 0x04) return null;
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const method = view.getUint16(8, true);
  if (method !== 0) return null;
  const uncompressedSize = view.getUint32(22, true);
  const nameLen = view.getUint16(26, true);
  const extraLen = view.getUint16(28, true);
  if (nameLen !== 8 || uncompressedSize === 0 || uncompressedSize > 96) return null;
  const nameStart = 30;
  const dataStart = nameStart + nameLen + extraLen;
  const dataEnd = dataStart + uncompressedSize;
  if (dataEnd > head.length) return null;

  let name = "";
  for (let i = 0; i < nameLen; i += 1) name += String.fromCharCode(head[nameStart + i]!);
  if (name !== "mimetype") return null;

  let mime = "";
  for (let i = dataStart; i < dataEnd; i += 1) mime += String.fromCharCode(head[i]!);
  return mime.trim().toLowerCase();
}

function isSupportedOdfMime(mime: string): boolean {
  return mime.startsWith(ODT_MIME_PREFIX) || mime.startsWith(ODP_MIME_PREFIX);
}

function isSupportedOdfExtension(fileName: string | undefined): boolean {
  const lower = (fileName ?? "").toLowerCase();
  return lower.endsWith(".odt") || lower.endsWith(".odp");
}

/** Bounded ZIP header + central directory probe for ODT/ODP packages. */
export async function probeOpenDocument({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  if (file.size < 30) return 0;

  let head: Uint8Array;
  try {
    head = await readBlob(file.slice(0, Math.min(file.size, HEADER_PROBE_BYTES)), signal);
  } catch (error) {
    if (isViewerAbortError(error)) throw error;
    return 0;
  }

  if (head.length < 4 || head[0] !== 0x50 || head[1] !== 0x4b || head[2] !== 0x03 || head[3] !== 0x04) {
    return 0;
  }

  const leadingMime = readLeadingMimetype(head);
  if (leadingMime !== null) {
    if (leadingMime.startsWith(ODF_MIME_PREFIX) && !isSupportedOdfMime(leadingMime)) {
      return 0;
    }
    if (!isSupportedOdfMime(leadingMime) && !isSupportedOdfExtension(file.name)) {
      return 0;
    }
  } else if (!isSupportedOdfExtension(file.name)) {
    return 0;
  }

  let names: ReadonlySet<string>;
  try {
    ({ names } = await readBookZipCatalog(file, signal));
  } catch (error) {
    if (isViewerAbortError(error)) throw error;
    return 0;
  }

  return names.has("content.xml") ? 3 : 0;
}

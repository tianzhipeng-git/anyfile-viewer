import { abortError, readBlob, type ProbeViewerContext } from "@anyfile/viewer-protocol";

import { inspectInsta360DngDirectory, locateTiffDirectory, type Insta360DngInspection } from "./dng-inspection";
import { inspectInsta360Photo, type Insta360PhotoInspection } from "./jpeg-inspection";

import { inspectInsta360Video, type Insta360VideoInspection } from "./video-inspection";

const JPEG_INSPECTION_BYTES = 1024 * 1024;
const DNG_DIRECTORY_WINDOW_BYTES = 64 * 1024;
/** Reuses completed probe results when `open()` inspects the same `File` instance. */
const inspectionCache = new WeakMap<File, Insta360Inspection | null>();

function extensionOf(name: string) {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot).toLowerCase();
}

export type Insta360Inspection = Insta360PhotoInspection | Insta360DngInspection | Insta360VideoInspection;

async function inspectInsta360Uncached(
  file: File,
  signal: AbortSignal,
): Promise<Insta360Inspection | undefined> {
  const extension = extensionOf(file.name);
  if (extension === ".insp" || extension === ".jpg" || extension === ".jpeg") {
    if (file.size === 0) return undefined;
    const bytes = await readBlob(file.slice(0, Math.min(file.size, JPEG_INSPECTION_BYTES)), signal);
    const photo = inspectInsta360Photo(bytes);
    if (!photo) return undefined;
    const expected = extension === ".insp" ? "dual-fisheye" : "equirectangular";
    return photo.layout === expected ? photo : undefined;
  }
  if (extension === ".dng") {
    if (file.size === 0) return undefined;
    const header = await readBlob(file.slice(0, Math.min(file.size, 8)), signal);
    const directory = locateTiffDirectory(header);
    if (!directory || directory.offset < 8 || directory.offset >= file.size) return undefined;
    const bytes = await readBlob(file.slice(directory.offset, Math.min(file.size, directory.offset + DNG_DIRECTORY_WINDOW_BYTES)), signal);
    return inspectInsta360DngDirectory(bytes, directory.offset, directory.offset, directory.littleEndian);
  }
  if (extension === ".lrv" || extension === ".insv") return inspectInsta360Video(file, signal);
  return undefined;
}

export async function inspectInsta360File(
  { file, signal }: ProbeViewerContext,
): Promise<Insta360Inspection | undefined> {
  if (signal.aborted) throw abortError();
  if (inspectionCache.has(file)) return inspectionCache.get(file) ?? undefined;
  const result = await inspectInsta360Uncached(file, signal);
  if (!signal.aborted) inspectionCache.set(file, result ?? null);
  return result;
}

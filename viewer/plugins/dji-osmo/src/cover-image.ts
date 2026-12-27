import { ViewerError, abortError, readBlob } from "@anyfile/viewer-protocol";

import type { DjiOsmoCoverSpan } from "./video-inspection";

const MAX_COVER_BYTES = 4 * 1024 * 1024;
/** `covr` box header + `data` box header + its type/locale prefix. */
const COVER_HEADER_BYTES = 24;

function createBitmapAbortably(factory: () => Promise<ImageBitmap>, signal: AbortSignal) {
  if (signal.aborted) return Promise.reject(abortError());
  const task = factory();
  return new Promise<ImageBitmap>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      reject(abortError());
      void task.then((bitmap) => bitmap.close(), () => undefined);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    void task.then((bitmap) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      resolve(bitmap);
    }, (error) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      reject(error);
    });
  });
}

/**
 * Decodes the DJI `covr` cover thumbnail. The span points at the `covr` box; the JPEG
 * payload is the following `covr { data { type=13, locale=0, JPEG } }` bytes.
 */
export async function decodeDjiOsmoCover(
  file: File,
  cover: DjiOsmoCoverSpan,
  signal: AbortSignal,
  invalidMessage: string,
  unsupportedMessage: string,
) {
  if (typeof createImageBitmap !== "function") throw new ViewerError("unsupported-environment", unsupportedMessage);
  if (cover.size > MAX_COVER_BYTES) throw new ViewerError("resource-limit", invalidMessage);
  const header = await readBlob(file.slice(cover.offset, cover.offset + COVER_HEADER_BYTES), signal);
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (header.length < COVER_HEADER_BYTES
    || view.getUint32(0) !== cover.size + COVER_HEADER_BYTES
    || String.fromCharCode(...header.subarray(4, 8)) !== "covr"
    || view.getUint32(8) !== cover.size + 16
    || String.fromCharCode(...header.subarray(12, 16)) !== "data"
    || view.getUint32(16) !== 13) {
    throw new ViewerError("invalid-file", invalidMessage);
  }
  const jpeg = await readBlob(file.slice(cover.offset + COVER_HEADER_BYTES, cover.offset + COVER_HEADER_BYTES + cover.size), signal);
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new ViewerError("invalid-file", invalidMessage);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createBitmapAbortably(() => createImageBitmap(new Blob([jpeg], { type: "image/jpeg" })), signal);
  } catch (error) {
    if (signal.aborted) throw abortError();
    throw new ViewerError("invalid-file", invalidMessage, { cause: error });
  }
  if (signal.aborted) {
    bitmap.close();
    throw abortError();
  }
  return bitmap;
}

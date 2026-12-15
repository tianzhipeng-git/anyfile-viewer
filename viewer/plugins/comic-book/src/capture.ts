import type { BookSource } from "@anyfile/archive-metadata-viewer/book-source";
import { ViewerError, abortError, type CaptureImageOptions } from "@anyfile/viewer-protocol";
import {
  canvasToPngBlob,
  combineCaptureSignal,
  computeCaptureDimensions,
  parseIndexedCaptureTarget,
  validateCaptureOptions,
} from "@anyfile/viewer-rendering/capture";
import { COMIC_LIMITS, type ComicPage } from "./model";

function mimeTypeForPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".avif")) return "image/avif";
  return "image/jpeg";
}

async function decodeImage(
  blob: Blob,
  signal: AbortSignal,
): Promise<{ readonly source: CanvasImageSource; readonly width: number; readonly height: number; readonly close: () => void }> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob);
    if (signal.aborted) {
      bitmap.close();
      throw abortError();
    }
    return {
      source: bitmap,
      width: Math.max(1, bitmap.width),
      height: Math.max(1, bitmap.height),
      close: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      if (signal.aborted) {
        reject(abortError());
        return;
      }
      const el = new Image();
      const cleanup = () => {
        signal.removeEventListener("abort", onAbort);
        el.onload = null;
        el.onerror = null;
      };
      const onAbort = () => {
        cleanup();
        reject(abortError());
      };
      signal.addEventListener("abort", onAbort, { once: true });
      el.onload = () => {
        cleanup();
        resolve(el);
      };
      el.onerror = () => {
        cleanup();
        reject(new ViewerError("invalid-file", "Failed to decode comic page image."));
      };
      el.src = url;
    });
    return {
      source: img,
      width: Math.max(1, img.naturalWidth || 800),
      height: Math.max(1, img.naturalHeight || 1200),
      close: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

export async function captureComicPage(
  zip: BookSource,
  pages: readonly ComicPage[],
  options: CaptureImageOptions,
  openSignal: AbortSignal,
  disposed: () => boolean,
): Promise<Blob> {
  validateCaptureOptions(options, openSignal, disposed(), "Comic book viewer");
  const pageIndex = parseIndexedCaptureTarget(options.target, pages.length, ["page"], "Comic page");
  const entry = pages[pageIndex]!;
  const captureSignal = combineCaptureSignal(openSignal, options.signal);
  const bytes = await zip.read(entry.path, COMIC_LIMITS.pageBytes, captureSignal);
  if (options.signal?.aborted) throw abortError();
  if (disposed() || openSignal.aborted) {
    throw new ViewerError("open-failed", "Comic book viewer has been disposed.");
  }

  const decoded = await decodeImage(new Blob([bytes as BlobPart], { type: mimeTypeForPath(entry.path) }), captureSignal);
  const canvas = document.createElement("canvas");
  try {
    if (options.signal?.aborted) throw abortError();
    if (disposed() || openSignal.aborted) {
      throw new ViewerError("open-failed", "Comic book viewer has been disposed.");
    }
    const { width, height } = computeCaptureDimensions(decoded.width, decoded.height, options.maxDimension, COMIC_LIMITS.pixels);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new ViewerError("unsupported-environment", "Canvas 2D is unavailable.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.source, 0, 0, width, height);
    return await canvasToPngBlob(canvas, "Comic page");
  } finally {
    decoded.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

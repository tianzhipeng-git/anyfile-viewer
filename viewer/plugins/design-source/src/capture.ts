import { AgentError, ViewerError, abortError, type CaptureImageOptions } from "@anyfile/viewer-protocol";
import {
  canvasToPngBlob,
  combineCaptureSignal,
  computeCaptureDimensions,
  parseIndexedCaptureTarget,
  validateCaptureOptions,
} from "@anyfile/viewer-rendering/capture";
import { computeContentBounds, type DesignDocument } from "./model";
import { renderDesignScene } from "./renderer";

const DEFAULT_WIDTH = 800;
const DEFAULT_HEIGHT = 600;
const PADDING = 24;

async function decodeThumbnail(
  bytes: Uint8Array,
  signal: AbortSignal,
): Promise<{ readonly source: CanvasImageSource; readonly width: number; readonly height: number; readonly close: () => void }> {
  const blob = new Blob([bytes as BlobPart]);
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
        reject(new ViewerError("invalid-file", "Failed to decode design thumbnail."));
      };
      el.src = url;
    });
    return {
      source: img,
      width: Math.max(1, img.naturalWidth || DEFAULT_WIDTH),
      height: Math.max(1, img.naturalHeight || DEFAULT_HEIGHT),
      close: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

export async function captureDesignPage(
  doc: DesignDocument,
  decodedImages: ReadonlyMap<string, HTMLImageElement | ImageBitmap>,
  options: CaptureImageOptions,
  openSignal: AbortSignal,
  disposed: () => boolean,
): Promise<Blob> {
  validateCaptureOptions(options, openSignal, disposed(), "Design viewer");
  const trimmed = options.target?.trim() ?? "";
  const captureSignal = combineCaptureSignal(openSignal, options.signal);

  if (trimmed === "preview" || (!trimmed && doc.pages.length === 0)) {
    if (!doc.thumbnail) {
      throw new AgentError("target-not-found", 'Design target "preview" is unavailable (no embedded thumbnail).');
    }
    const decoded = await decodeThumbnail(doc.thumbnail, captureSignal);
    const canvas = document.createElement("canvas");
    try {
      if (options.signal?.aborted) throw abortError();
      if (disposed() || openSignal.aborted) throw new ViewerError("open-failed", "Design viewer has been disposed.");
      const { width, height } = computeCaptureDimensions(decoded.width, decoded.height, options.maxDimension);
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) throw new ViewerError("unsupported-environment", "Canvas 2D is unavailable.");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(decoded.source, 0, 0, width, height);
      return await canvasToPngBlob(canvas, "Design preview");
    } finally {
      decoded.close();
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  const pageIndex = parseIndexedCaptureTarget(options.target, doc.pages.length, ["page"], "Design page");
  const page = doc.pages[pageIndex]!;
  const bounds = computeContentBounds(page.rootNodes);
  const contentW = bounds.width > 0 ? bounds.width : DEFAULT_WIDTH;
  const contentH = bounds.height > 0 ? bounds.height : DEFAULT_HEIGHT;
  const { width, height } = computeCaptureDimensions(contentW + PADDING * 2, contentH + PADDING * 2, options.maxDimension);
  const fitScale = Math.min(
    Math.max(1, width - PADDING) / contentW,
    Math.max(1, height - PADDING) / contentH,
  );

  const canvas = document.createElement("canvas");
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new ViewerError("unsupported-environment", "Canvas 2D is unavailable.");
    renderDesignScene(ctx, width, height, 1, {
      page,
      focusedArtboard: undefined,
      selectedNodeId: undefined,
      images: decodedImages,
      contentBounds: bounds,
      transform: { scale: fitScale, panX: 0, panY: 0 },
    });
    if (options.signal?.aborted) throw abortError();
    if (disposed() || openSignal.aborted) throw new ViewerError("open-failed", "Design viewer has been disposed.");
    return await canvasToPngBlob(canvas, "Design page");
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

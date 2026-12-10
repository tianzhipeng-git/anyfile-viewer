import {
  AgentError,
  ViewerError,
  abortError,
  parsePageTarget,
  type CaptureImageOptions,
  type Locale,
} from "@anyfile/viewer-protocol";
import {
  createPagedDocumentViewport,
  type PageSize,
  type PagedDocumentSource,
} from "@anyfile/viewer-rendering/paged";
import { EngineError } from "./engine";
import type { PublisherCopy } from "./messages";
import { parseSvgPage, type ParsedSvgPage } from "./svg-page";
import { MAX_RENDER_PIXELS } from "./types";
import type { PublisherClient } from "./worker-client";

const PLUGIN_ID = "microsoft-publisher";
const PAGE_CACHE_LIMIT = 16;

interface CachedSvgPage {
  readonly svg: string;
  readonly parsed: ParsedSvgPage;
}

/**
 * Rasterizes an SVG string onto a canvas via an isolated `<img>` element.
 * Scripts and external subresources are disabled by the browser in SVG images;
 * SVG markup is never injected into the application DOM.
 */
async function drawSvgToCanvas(
  svg: string,
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  signal: AbortSignal,
  copy: PublisherCopy,
): Promise<boolean> {
  if (signal.aborted) throw abortError();
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      const finish = (error?: unknown) => {
        image.onload = image.onerror = null;
        signal.removeEventListener("abort", onAbort);
        if (error) reject(error);
        else resolve(image);
      };
      const onAbort = () => finish(abortError());
      signal.addEventListener("abort", onAbort, { once: true });
      image.onload = () => finish();
      image.onerror = () => finish(new ViewerError("invalid-file", copy.invalid));
      image.src = url;
    });
    if (signal.aborted) throw abortError();
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return true;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function createPublisherView(
  fileName: string,
  locale: Locale,
  pageCount: number,
  firstPage: CachedSvgPage,
  client: PublisherClient,
  copy: PublisherCopy,
  signal: AbortSignal,
) {
  let disposed = false;
  const cache = new Map<number, Promise<CachedSvgPage>>([[0, Promise.resolve(firstPage)]]);

  const loadPage = (index: number): Promise<CachedSvgPage> => {
    let promise = cache.get(index);
    if (promise) {
      cache.delete(index);
    } else {
      promise = client
        .page(index)
        .then((svg) => ({ svg, parsed: parseSvgPage(svg) }))
        .catch((error: unknown) => {
          cache.delete(index);
          if (error instanceof EngineError) {
            throw new ViewerError(error.code, error.code === "resource-limit" ? copy.limit : copy.invalid, {
              cause: error,
            });
          }
          throw error;
        });
    }
    cache.set(index, promise);
    for (const key of cache.keys()) {
      if (cache.size <= PAGE_CACHE_LIMIT) break;
      if (key !== index) cache.delete(key);
    }
    return promise;
  };

  const fallbackSize: PageSize = { width: firstPage.parsed.widthPx, height: firstPage.parsed.heightPx };

  const source: PagedDocumentSource = {
    pageCount,
    defaultPageSize: fallbackSize,
    async renderPage(index, canvas, request) {
      const entry = await loadPage(index);
      if (disposed || request.signal.aborted) return undefined;
      await drawSvgToCanvas(
        entry.svg,
        canvas,
        request.displayWidth * request.pixelRatio,
        request.displayHeight * request.pixelRatio,
        request.signal,
        copy,
      );
      return { width: entry.parsed.widthPx, height: entry.parsed.heightPx };
    },
    async renderThumbnail(index, canvas, width, height, thumbSignal) {
      const entry = await loadPage(index);
      if (disposed || thumbSignal.aborted) return;
      await drawSvgToCanvas(entry.svg, canvas, width, height, thumbSignal, copy);
    },
    dispose() {
      disposed = true;
      cache.clear();
    },
  };

  const viewport = createPagedDocumentViewport({
    fileName,
    locale,
    className: "anyfile-publisher-viewer",
    source,
    initialStatus: copy.ready,
    maxRenderPixels: MAX_RENDER_PIXELS,
    copy: { noOutline: copy.noOutline, renderFailed: copy.renderFailed },
  });

  const captureImage = async (options: CaptureImageOptions): Promise<Blob> => {
    if (options.signal?.aborted) throw abortError();
    if (disposed || signal.aborted) {
      throw new ViewerError("open-failed", "Publisher viewer has been disposed.");
    }
    if (!Number.isFinite(options.maxDimension) || options.maxDimension < 1) {
      throw new AgentError("invalid-argument", "maxDimension must be a positive number.", { pluginId: PLUGIN_ID });
    }

    const pageIndex = options.target ? parsePageTarget(options.target, pageCount, PLUGIN_ID) : 0;
    const drawSignal =
      options.signal && typeof AbortSignal.any === "function"
        ? AbortSignal.any([signal, options.signal])
        : (options.signal ?? signal);

    const entry = await loadPage(pageIndex);
    if (options.signal?.aborted) throw abortError();
    if (disposed || signal.aborted) {
      throw new ViewerError("open-failed", "Publisher viewer has been disposed.");
    }

    const maxDim = Math.round(options.maxDimension);
    const naturalWidth = Math.max(1, entry.parsed.widthPx * 2);
    const naturalHeight = Math.max(1, entry.parsed.heightPx * 2);
    const maxSide = Math.max(naturalWidth, naturalHeight);
    let scale = maxSide > maxDim ? maxDim / maxSide : 1;
    const pixels = naturalWidth * scale * naturalHeight * scale;
    if (pixels > MAX_RENDER_PIXELS) {
      scale *= Math.sqrt(MAX_RENDER_PIXELS / pixels);
    }
    const width = Math.max(1, Math.min(maxDim, Math.round(naturalWidth * scale)));
    const height = Math.max(1, Math.min(maxDim, Math.round(naturalHeight * scale)));

    const canvas = document.createElement("canvas");
    try {
      const ok = await drawSvgToCanvas(entry.svg, canvas, width, height, drawSignal, copy);
      if (options.signal?.aborted) throw abortError();
      if (disposed || signal.aborted) {
        throw new ViewerError("open-failed", "Publisher viewer has been disposed.");
      }
      if (!ok) throw new ViewerError("open-failed", "Failed to render Publisher page to canvas.");
      return await new Promise<Blob>((resolve, reject) => {
        if (typeof canvas.toBlob !== "function") {
          reject(new ViewerError("unsupported-environment", "Canvas PNG export is unavailable."));
          return;
        }
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new ViewerError("open-failed", "Failed to encode rendered Publisher page as PNG."));
        }, "image/png");
      });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  };

  return {
    root: viewport.root,
    jumpToPage: viewport.jumpToPage,
    captureImage,
    dispose() {
      if (disposed) return;
      disposed = true;
      viewport.dispose();
      cache.clear();
    },
  };
}

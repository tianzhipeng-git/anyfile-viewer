import { AgentError, ViewerError, abortError, type CaptureImageOptions } from "@anyfile/viewer-protocol";

export const DEFAULT_MAX_CAPTURE_PIXELS = 16_000_000;

export function validateCaptureOptions(
  options: CaptureImageOptions,
  openSignal: AbortSignal,
  disposed: boolean,
  viewerLabel: string,
): void {
  if (options.signal?.aborted) throw abortError();
  if (disposed || openSignal.aborted) {
    throw new ViewerError("open-failed", `${viewerLabel} has been disposed.`);
  }
  if (!Number.isFinite(options.maxDimension) || options.maxDimension < 1) {
    throw new AgentError("invalid-argument", "maxDimension must be a positive number.");
  }
}

export function combineCaptureSignal(openSignal: AbortSignal, captureSignal?: AbortSignal): AbortSignal {
  if (captureSignal && typeof AbortSignal.any === "function") {
    return AbortSignal.any([openSignal, captureSignal]);
  }
  return captureSignal ?? openSignal;
}

export function computeCaptureDimensions(
  natW: number,
  natH: number,
  maxDimension: number,
  maxPixels = DEFAULT_MAX_CAPTURE_PIXELS,
): { readonly width: number; readonly height: number; readonly scale: number } {
  const safeW = Math.max(1, natW);
  const safeH = Math.max(1, natH);
  const maxDim = Math.round(maxDimension);
  let scale = Math.min(1, maxDim / Math.max(safeW, safeH));
  const pixels = safeW * scale * safeH * scale;
  if (pixels > maxPixels) scale *= Math.sqrt(maxPixels / pixels);
  const width = Math.max(1, Math.min(maxDim, Math.round(safeW * scale)));
  const height = Math.max(1, Math.min(maxDim, Math.round(safeH * scale)));
  return { width, height, scale };
}

export function parseIndexedCaptureTarget(
  target: string | undefined,
  count: number,
  prefixes: readonly string[],
  label: string,
): number {
  const trimmed = target?.trim() ?? "";
  if (!trimmed) {
    if (count < 1) throw new AgentError("target-not-found", `${label} has no renderable items.`);
    return 0;
  }
  const prefixGroup = prefixes.length > 0 ? `(?:(?:${prefixes.join("|")}):)?` : "";
  const match = new RegExp(`^${prefixGroup}([1-9]\\d*)$`).exec(trimmed);
  const index = Number(match?.[1] ?? Number.NaN);
  if (!(index >= 1 && index <= count)) {
    throw new AgentError("target-not-found", `${label} target "${target}" is out of range (1..${count}).`);
  }
  return index - 1;
}

export function canvasToPngBlob(canvas: HTMLCanvasElement, label: string): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    if (typeof canvas.toBlob !== "function") {
      reject(new ViewerError("unsupported-environment", "Canvas PNG export is unavailable."));
      return;
    }
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new ViewerError("open-failed", `Failed to encode ${label} as PNG.`));
    }, "image/png");
  });
}

export function collectStyleText(...roots: readonly (ParentNode | null | undefined)[]): string {
  const parts: string[] = [];
  for (const root of roots) {
    if (!root) continue;
    for (const el of root.querySelectorAll("style")) {
      if (el.textContent) parts.push(el.textContent);
    }
  }
  return parts.join("\n");
}

function inlineLoadedImages(source: HTMLElement, clone: HTMLElement): void {
  const srcImgs = source.querySelectorAll("img");
  const cloneImgs = clone.querySelectorAll("img");
  for (let i = 0; i < Math.min(srcImgs.length, cloneImgs.length); i += 1) {
    const srcImg = srcImgs[i]!;
    const cloneImg = cloneImgs[i]!;
    if (!srcImg.complete || srcImg.naturalWidth === 0 || !cloneImg.src.startsWith("blob:")) continue;
    const temp = document.createElement("canvas");
    temp.width = srcImg.naturalWidth;
    temp.height = srcImg.naturalHeight;
    const tctx = temp.getContext("2d");
    if (tctx) {
      try {
        tctx.drawImage(srcImg, 0, 0);
        cloneImg.src = temp.toDataURL("image/png");
      } catch {
        // Ignore tainted or non-exportable images.
      }
    }
    temp.width = 0;
    temp.height = 0;
  }
}

async function drawSvgUrlToCanvas(
  ctx: CanvasRenderingContext2D,
  svg: string,
  width: number,
  height: number,
  signal: AbortSignal,
): Promise<boolean> {
  if (typeof Image === "undefined") return false;
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return await new Promise<boolean>((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    const img = new Image();
    const cleanup = () => {
      signal.removeEventListener("abort", onAbort);
      img.onload = null;
      img.onerror = null;
    };
    const onAbort = () => {
      cleanup();
      reject(abortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    img.onload = () => {
      cleanup();
      try {
        ctx.drawImage(img, 0, 0, width, height);
        resolve(true);
      } catch {
        resolve(false);
      }
    };
    img.onerror = () => {
      cleanup();
      resolve(false);
    };
    img.src = dataUrl;
  });
}

function paintTextFallback(
  ctx: CanvasRenderingContext2D,
  element: HTMLElement,
  width: number,
  height: number,
  background: string,
): void {
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#111827";
  const fontSize = Math.max(10, Math.round(width / 54));
  ctx.font = `${fontSize}px system-ui, sans-serif`;
  const lines = (element.textContent ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const pad = Math.max(12, Math.round(width * 0.05));
  const lineHeight = Math.round(fontSize * 1.45);
  let y = pad + fontSize;
  for (const line of lines) {
    if (y > height - pad) break;
    ctx.fillText(line.slice(0, 120), pad, y);
    y += lineHeight;
  }
}

export interface CaptureDomOptions {
  readonly styleText?: string;
  readonly natW: number;
  readonly natH: number;
  readonly options: CaptureImageOptions;
  readonly openSignal: AbortSignal;
  readonly disposed?: () => boolean;
  readonly label: string;
  readonly background?: string;
  readonly maxPixels?: number;
  readonly clone?: boolean;
}

export async function captureDomElementToPng(element: HTMLElement, config: CaptureDomOptions): Promise<Blob> {
  const {
    styleText = "",
    natW,
    natH,
    options,
    openSignal,
    disposed = () => false,
    label,
    background = "#ffffff",
    maxPixels = DEFAULT_MAX_CAPTURE_PIXELS,
    clone = true,
  } = config;

  validateCaptureOptions(options, openSignal, disposed(), label);
  const { width, height } = computeCaptureDimensions(natW, natH, options.maxDimension, maxPixels);
  const captureSignal = combineCaptureSignal(openSignal, options.signal);

  const canvas = document.createElement("canvas");
  try {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new ViewerError("unsupported-environment", "Canvas 2D is unavailable.");
    canvas.width = width;
    canvas.height = height;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);

    let drawn = false;
    if (typeof XMLSerializer !== "undefined" && typeof Image !== "undefined") {
      const targetNode = clone ? (element.cloneNode(true) as HTMLElement) : element;
      if (clone) inlineLoadedImages(element, targetNode);
      const wrapper = document.createElement("div");
      wrapper.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
      wrapper.style.width = `${Math.max(1, Math.round(natW))}px`;
      wrapper.style.height = `${Math.max(1, Math.round(natH))}px`;
      wrapper.style.background = background;
      wrapper.style.overflow = "hidden";
      if (styleText) {
        const styleEl = document.createElement("style");
        styleEl.textContent = styleText;
        wrapper.append(styleEl);
      }
      wrapper.append(targetNode);
      const serialized = new XMLSerializer().serializeToString(wrapper);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.max(1, Math.round(natW))}" height="${Math.max(1, Math.round(natH))}"><foreignObject width="100%" height="100%">${serialized}</foreignObject></svg>`;
      drawn = await drawSvgUrlToCanvas(ctx, svg, width, height, captureSignal);
    }

    if (options.signal?.aborted) throw abortError();
    if (disposed() || openSignal.aborted) {
      throw new ViewerError("open-failed", `${label} has been disposed.`);
    }
    if (!drawn) paintTextFallback(ctx, element, width, height, background);

    return await canvasToPngBlob(canvas, label);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export interface CaptureSvgOptions {
  readonly svg: string;
  readonly natW: number;
  readonly natH: number;
  readonly options: CaptureImageOptions;
  readonly openSignal: AbortSignal;
  readonly disposed?: () => boolean;
  readonly label: string;
  readonly background?: string;
  readonly maxPixels?: number;
}

export async function captureSvgStringToPng(config: CaptureSvgOptions): Promise<Blob> {
  const {
    svg,
    natW,
    natH,
    options,
    openSignal,
    disposed = () => false,
    label,
    background = "#ffffff",
    maxPixels = DEFAULT_MAX_CAPTURE_PIXELS,
  } = config;

  validateCaptureOptions(options, openSignal, disposed(), label);
  const { width, height } = computeCaptureDimensions(natW, natH, options.maxDimension, maxPixels);
  const captureSignal = combineCaptureSignal(openSignal, options.signal);

  const canvas = document.createElement("canvas");
  try {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new ViewerError("unsupported-environment", "Canvas 2D is unavailable.");
    canvas.width = width;
    canvas.height = height;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);

    const drawn = await drawSvgUrlToCanvas(ctx, svg, width, height, captureSignal);
    if (options.signal?.aborted) throw abortError();
    if (disposed() || openSignal.aborted) {
      throw new ViewerError("open-failed", `${label} has been disposed.`);
    }
    if (!drawn && typeof Image !== "undefined") {
      // Leave the clean background canvas in headless/DOM-only environments where SVG Image decoding is stubbed.
    }

    return await canvasToPngBlob(canvas, label);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

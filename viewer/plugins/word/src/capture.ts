import { AgentError, ViewerError, abortError, type CaptureImageOptions } from "@anyfile/viewer-protocol";

const MAX_CANVAS_PIXELS = 16_000_000;
const DEFAULT_PAGE_WIDTH = 816;
const DEFAULT_PAGE_HEIGHT = 1056;

export function parseWordCaptureTarget(target: string | undefined, pageCount: number): number {
  const trimmed = target?.trim() ?? "";
  if (!trimmed) return 0;
  const page = Number(/^(?:(?:page|section):)?([1-9]\d*)$/.exec(trimmed)?.[1] ?? Number.NaN);
  if (!(page >= 1 && page <= pageCount)) {
    throw new AgentError("target-not-found", `Word page target "${target}" is out of range (1..${pageCount}).`);
  }
  return page - 1;
}

function collectStyleText(root: HTMLElement, generatedStyles: HTMLElement): string {
  const parts: string[] = [];
  for (const el of [...root.querySelectorAll("style"), ...generatedStyles.querySelectorAll("style")]) {
    if (el.textContent) parts.push(el.textContent);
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

async function tryRasterizeViaSvg(
  ctx: CanvasRenderingContext2D,
  pageEl: HTMLElement,
  styleText: string,
  natW: number,
  natH: number,
  width: number,
  height: number,
  signal: AbortSignal,
): Promise<boolean> {
  if (typeof XMLSerializer === "undefined" || typeof Image === "undefined") return false;
  const clone = pageEl.cloneNode(true) as HTMLElement;
  inlineLoadedImages(pageEl, clone);
  const wrapper = document.createElement("div");
  wrapper.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
  wrapper.style.width = `${natW}px`;
  wrapper.style.height = `${natH}px`;
  wrapper.style.background = "#ffffff";
  wrapper.style.overflow = "hidden";
  if (styleText) {
    const styleEl = document.createElement("style");
    styleEl.textContent = styleText;
    wrapper.append(styleEl);
  }
  wrapper.append(clone);
  const serialized = new XMLSerializer().serializeToString(wrapper);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${natW}" height="${natH}"><foreignObject width="100%" height="100%">${serialized}</foreignObject></svg>`;
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

  return await new Promise<boolean>((resolve, reject) => {
    if (signal.aborted) { reject(abortError()); return; }
    const img = new Image();
    const cleanup = () => {
      signal.removeEventListener("abort", onAbort);
      img.onload = null;
      img.onerror = null;
    };
    const onAbort = () => { cleanup(); reject(abortError()); };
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
    img.onerror = () => { cleanup(); resolve(false); };
    img.src = dataUrl;
  });
}

function paintTextFallback(ctx: CanvasRenderingContext2D, pageEl: HTMLElement, width: number, height: number): void {
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#111827";
  const fontSize = Math.max(10, Math.round(width / 56));
  ctx.font = `${fontSize}px system-ui, sans-serif`;
  const lines = (pageEl.textContent ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const pad = Math.max(12, Math.round(width * 0.05));
  const lineHeight = Math.round(fontSize * 1.45);
  let y = pad + fontSize;
  for (const line of lines) {
    if (y > height - pad) break;
    ctx.fillText(line.slice(0, 120), pad, y);
    y += lineHeight;
  }
}

export async function captureWordPage(
  root: HTMLElement,
  documentHost: HTMLElement,
  generatedStyles: HTMLElement,
  options: CaptureImageOptions,
  openSignal: AbortSignal,
): Promise<Blob> {
  if (options.signal?.aborted) throw abortError();
  if (openSignal.aborted) throw new ViewerError("open-failed", "Word viewer has been disposed.");
  if (!Number.isFinite(options.maxDimension) || options.maxDimension < 1) {
    throw new AgentError("invalid-argument", "maxDimension must be a positive number.");
  }

  const sections = Array.from(documentHost.querySelectorAll<HTMLElement>("section.anyfile-docx"));
  const pages = sections.length > 0 ? sections : [documentHost];
  const pageIndex = parseWordCaptureTarget(options.target, pages.length);
  const pageEl = pages[pageIndex]!;

  const rect = typeof pageEl.getBoundingClientRect === "function" ? pageEl.getBoundingClientRect() : null;
  const natW = Math.max(1, Math.round(rect?.width || pageEl.scrollWidth || DEFAULT_PAGE_WIDTH));
  const natH = Math.max(1, Math.round(rect?.height || pageEl.scrollHeight || DEFAULT_PAGE_HEIGHT));

  const maxDim = Math.round(options.maxDimension);
  let scale = Math.min(1, maxDim / Math.max(natW, natH));
  const pixels = natW * scale * natH * scale;
  if (pixels > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
  const width = Math.max(1, Math.min(maxDim, Math.round(natW * scale)));
  const height = Math.max(1, Math.min(maxDim, Math.round(natH * scale)));

  const captureSignal = options.signal && typeof AbortSignal.any === "function"
    ? AbortSignal.any([openSignal, options.signal])
    : (options.signal ?? openSignal);

  const canvas = document.createElement("canvas");
  try {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new ViewerError("unsupported-environment", "Canvas 2D is unavailable.");
    canvas.width = width;
    canvas.height = height;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    const styleText = collectStyleText(root, generatedStyles);
    const drawn = await tryRasterizeViaSvg(ctx, pageEl, styleText, natW, natH, width, height, captureSignal);
    if (options.signal?.aborted) throw abortError();
    if (openSignal.aborted) throw new ViewerError("open-failed", "Word viewer has been disposed.");
    if (!drawn) paintTextFallback(ctx, pageEl, width, height);

    return await new Promise<Blob>((resolve, reject) => {
      if (typeof canvas.toBlob !== "function") {
        reject(new ViewerError("unsupported-environment", "Canvas PNG export is unavailable."));
        return;
      }
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new ViewerError("open-failed", "Failed to encode the Word page as PNG."));
      }, "image/png");
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

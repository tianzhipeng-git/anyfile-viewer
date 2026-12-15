import { AgentError, ViewerError, abortError, type CaptureImageOptions } from "@anyfile/viewer-protocol";
import type { LegacyOfficeModel } from "./model";

const MAX_CANVAS_PIXELS = 16_000_000;
const DEFAULT_DOC_WIDTH = 816;
const DEFAULT_DOC_HEIGHT = 1056;
const DEFAULT_SLIDE_WIDTH = 960;
const DEFAULT_SLIDE_HEIGHT = 540;

export function parseLegacyCaptureTarget(
  target: string | undefined,
  count: number,
  kind: LegacyOfficeModel["kind"],
): number {
  const trimmed = target?.trim() ?? "";
  if (!trimmed) {
    if (count < 1) throw new AgentError("target-not-found", `Legacy Office ${kind} has no renderable items.`);
    return 0;
  }
  const pattern = kind === "presentation" ? /^(?:(?:slide|page):)?([1-9]\d*)$/ : /^(?:(?:page|section):)?([1-9]\d*)$/;
  const index = Number(pattern.exec(trimmed)?.[1] ?? Number.NaN);
  if (!(index >= 1 && index <= count)) {
    throw new AgentError("target-not-found", `Legacy Office target "${target}" is out of range (1..${count}).`);
  }
  return index - 1;
}

function splitPaperIntoPages(paper: HTMLElement): HTMLElement[] {
  const pages: Node[][] = [[]];
  for (const child of Array.from(paper.childNodes)) {
    if (child instanceof HTMLElement && child.classList.contains("anyfile-legacy-office__page-break")) {
      pages.push([]);
    } else {
      pages.at(-1)!.push(child);
    }
  }
  return pages.map((nodes) => {
    const page = document.createElement("article");
    page.className = "anyfile-legacy-office__paper";
    for (const node of nodes) page.append(node.cloneNode(true));
    return page;
  });
}

function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
    binary += String.fromCharCode(...slice);
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

function inlineLegacyImages(clone: HTMLElement, model: LegacyOfficeModel): void {
  const imgs = clone.querySelectorAll("img");
  let idx = 0;
  for (const img of imgs) {
    if (!img.src.startsWith("blob:")) continue;
    const asset = model.images[idx++];
    if (asset) img.src = bytesToDataUrl(asset.bytes, asset.mimeType);
  }
}

async function tryRasterizeViaSvg(
  ctx: CanvasRenderingContext2D,
  targetEl: HTMLElement,
  styleText: string,
  natW: number,
  natH: number,
  width: number,
  height: number,
  signal: AbortSignal,
): Promise<boolean> {
  if (typeof XMLSerializer === "undefined" || typeof Image === "undefined") return false;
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
  wrapper.append(targetEl);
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

function paintTextFallback(ctx: CanvasRenderingContext2D, el: HTMLElement, width: number, height: number): void {
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#111827";
  const fontSize = Math.max(10, Math.round(width / 52));
  ctx.font = `${fontSize}px system-ui, sans-serif`;
  const lines = (el.textContent ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const pad = Math.max(12, Math.round(width * 0.05));
  const lineHeight = Math.round(fontSize * 1.45);
  let y = pad + fontSize;
  for (const line of lines) {
    if (y > height - pad) break;
    ctx.fillText(line.slice(0, 120), pad, y);
    y += lineHeight;
  }
}

export async function captureLegacyOfficePage(
  root: HTMLElement,
  model: LegacyOfficeModel,
  options: CaptureImageOptions,
  openSignal: AbortSignal,
): Promise<Blob> {
  if (options.signal?.aborted) throw abortError();
  if (openSignal.aborted) throw new ViewerError("open-failed", "Legacy Office viewer has been disposed.");
  if (!Number.isFinite(options.maxDimension) || options.maxDimension < 1) {
    throw new AgentError("invalid-argument", "maxDimension must be a positive number.");
  }

  let targetEl: HTMLElement;
  let natW: number;
  let natH: number;

  if (model.kind === "presentation") {
    const cards = Array.from(root.querySelectorAll<HTMLElement>(".anyfile-legacy-office__slide-card"));
    const index = parseLegacyCaptureTarget(options.target, cards.length, "presentation");
    const card = cards[index]!;
    const stage = card.querySelector<HTMLElement>(".anyfile-legacy-office__slide-stage");
    targetEl = (stage ?? card).cloneNode(true) as HTMLElement;
    targetEl.hidden = false;
    const aspect = model.slideWidth > 0 && model.slideHeight > 0 ? model.slideWidth / model.slideHeight : DEFAULT_SLIDE_WIDTH / DEFAULT_SLIDE_HEIGHT;
    natW = DEFAULT_SLIDE_WIDTH;
    natH = Math.max(1, Math.round(DEFAULT_SLIDE_WIDTH / aspect));
  } else {
    const paper = root.querySelector<HTMLElement>(".anyfile-legacy-office__paper");
    const pages = paper ? splitPaperIntoPages(paper) : [root.cloneNode(true) as HTMLElement];
    const index = parseLegacyCaptureTarget(options.target, pages.length, "document");
    targetEl = pages[index]!;
    const rect = paper && typeof paper.getBoundingClientRect === "function" ? paper.getBoundingClientRect() : null;
    natW = Math.max(1, Math.round(rect?.width || DEFAULT_DOC_WIDTH));
    natH = Math.max(1, Math.round(DEFAULT_DOC_HEIGHT));
  }

  inlineLegacyImages(targetEl, model);

  const maxDim = Math.round(options.maxDimension);
  let scale = Math.min(1, maxDim / Math.max(natW, natH));
  const pixels = natW * scale * natH * scale;
  if (pixels > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
  const width = Math.max(1, Math.min(maxDim, Math.round(natW * scale)));
  const height = Math.max(1, Math.min(maxDim, Math.round(natH * scale)));

  const captureSignal = options.signal && typeof AbortSignal.any === "function"
    ? AbortSignal.any([openSignal, options.signal])
    : (options.signal ?? openSignal);

  const styleText = Array.from(root.querySelectorAll("style")).map((el) => el.textContent ?? "").join("\n");
  const canvas = document.createElement("canvas");
  try {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new ViewerError("unsupported-environment", "Canvas 2D is unavailable.");
    canvas.width = width;
    canvas.height = height;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    const drawn = await tryRasterizeViaSvg(ctx, targetEl, styleText, natW, natH, width, height, captureSignal);
    if (options.signal?.aborted) throw abortError();
    if (openSignal.aborted) throw new ViewerError("open-failed", "Legacy Office viewer has been disposed.");
    if (!drawn) paintTextFallback(ctx, targetEl, width, height);

    return await new Promise<Blob>((resolve, reject) => {
      if (typeof canvas.toBlob !== "function") {
        reject(new ViewerError("unsupported-environment", "Canvas PNG export is unavailable."));
        return;
      }
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new ViewerError("open-failed", "Failed to encode the Legacy Office page as PNG."));
      }, "image/png");
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

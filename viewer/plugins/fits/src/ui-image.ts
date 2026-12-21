import { runWorkerTask } from "@anyfile/runtime-assets";
import { selectMessages, type Locale } from "@anyfile/viewer-protocol";
import { createNotice, el } from "@anyfile/viewer-ui";

import { FitsImageViewport } from "./image-view";
import type { FitsHdu, FitsRenderedImage } from "./model";
import type { FitsImageWorkerRequest } from "./image-worker";

const IMAGE_DECODE_TIMEOUT_MS = 30_000;

export function decodeFitsImageInWorker(file: File, hdu: FitsHdu, signal: AbortSignal): Promise<FitsRenderedImage> {
  return runWorkerTask<FitsImageWorkerRequest, FitsRenderedImage>({
    createWorker: () => new Worker(new URL("./image-worker.ts", import.meta.url), { type: "module" }),
    request: { file, hdu },
    signal,
    timeoutMs: IMAGE_DECODE_TIMEOUT_MS,
    timeoutError: { code: "resource-limit", message: "FITS image decode timed out." },
    workerError: { code: "invalid-file", message: "FITS image worker failed." },
  });
}

export interface FitsImagePanel {
  readonly element: HTMLElement;
  dispose(): void;
}

/** Image tab body: a zoomable canvas plus its value statistics and WCS summary. */
export function createImagePanel(file: File, hdu: FitsHdu, locale: Locale, signal: AbortSignal): FitsImagePanel {
  const copy = selectMessages(locale, {
    en: {
      zoomIn: "Zoom in", zoomOut: "Zoom out", fit: "Fit", actual: "Actual size",
      rotateLeft: "Rotate left", rotateRight: "Rotate right", canvas: "FITS image canvas, draggable and zoomable",
      loading: "Decoding image pixels…", error: "The image pixels could not be decoded.",
      min: "Minimum", max: "Maximum", mean: "Mean", bitpix: "BITPIX",
      shape: "Shape", bscale: "BSCALE", bzero: "BZERO",
      truncated: "This image was larger than the preview budget; only its leading rows are shown.",
      sliceNote: "Showing the first plane",
      wcsTitle: "WCS coordinate system", ctype1: "Axis 1 type", ctype2: "Axis 2 type",
      crpix: "Reference pixel", crval: "Reference value", cdelt: "Step", cunit: "Unit",
      radesys: "Coordinate frame", equinox: "Equinox", cdMatrix: "Uses CD matrix",
    },
    "zh-CN": {
      zoomIn: "放大", zoomOut: "缩小", fit: "适合窗口", actual: "实际大小",
      rotateLeft: "向左旋转", rotateRight: "向右旋转", canvas: "FITS 图像画布，可拖动和缩放",
      loading: "正在解码图像像素…", error: "无法解码该图像像素。",
      min: "最小值", max: "最大值", mean: "平均值", bitpix: "BITPIX",
      shape: "形状", bscale: "BSCALE", bzero: "BZERO",
      truncated: "该图像超过预览预算，仅显示前若干行。",
      sliceNote: "显示第一个平面",
      wcsTitle: "WCS 天球坐标", ctype1: "轴 1 类型", ctype2: "轴 2 类型",
      crpix: "参考像素", crval: "参考值", cdelt: "步长", cunit: "单位",
      radesys: "坐标参照系", equinox: "历元", cdMatrix: "使用 CD 矩阵",
    },
  });

  const element = el("div", "anyfile-fits-viewer__image");
  const controls = el("div", "anyfile-fits-viewer__image-controls");
  const canvasHost = el("div", "anyfile-fits-viewer__image-canvas") as HTMLDivElement;
  canvasHost.tabIndex = 0;
  canvasHost.setAttribute("aria-label", copy.canvas);
  const canvas = document.createElement("canvas");
  canvasHost.append(canvas);

  const button = (label: string, text: string) => {
    const control = document.createElement("button");
    control.type = "button";
    control.setAttribute("aria-label", label);
    control.title = label;
    control.textContent = text;
    return control;
  };
  const zoomOut = button(copy.zoomOut, "−");
  const zoomValue = document.createElement("output");
  zoomValue.className = "anyfile-fits-viewer__image-zoom";
  zoomValue.setAttribute("aria-live", "polite");
  const zoomIn = button(copy.zoomIn, "+");
  const fit = button(copy.fit, copy.fit);
  const actual = button(copy.actual, "1:1");
  const rotateLeft = button(copy.rotateLeft, "↺");
  const rotateRight = button(copy.rotateRight, "↻");
  const status = el("div", "anyfile-fits-viewer__stats") as HTMLDivElement;
  controls.append(zoomOut, zoomValue, zoomIn, fit, actual, rotateLeft, rotateRight);
  element.append(controls, canvasHost, status);

  let viewport: FitsImageViewport | undefined;
  let disposed = false;

  try {
    viewport = new FitsImageViewport({ viewport: canvasHost, canvas, zoomValue, zoomIn, zoomOut, fit, actual, rotateLeft, rotateRight });
  } catch {
    status.append(createNotice(copy.error, "danger"));
    return { element, dispose() { disposed = true; } };
  }

  status.append(createNotice(copy.loading, "info"));
  void decodeFitsImageInWorker(file, hdu, signal)
    .then((image) => {
      if (disposed || signal.aborted) return;
      status.replaceChildren();
      void viewport?.setImage(image);
      status.append(...statNodes(image, hdu, copy));
      if (hdu.image?.sliceNote) status.append(createNotice(`${copy.sliceNote}: ${hdu.image.sliceNote}`, "info"));
      if (image.truncated) status.append(createNotice(copy.truncated, "warning"));
      if (hdu.image?.wcs) element.append(wcsNode(hdu.image, copy));
    })
    .catch(() => {
      if (disposed) return;
      status.replaceChildren(createNotice(copy.error, "danger"));
    });

  return {
    element,
    dispose() {
      if (disposed) return;
      disposed = true;
      viewport?.dispose();
      viewport = undefined;
    },
  };
}

function statNodes(image: FitsRenderedImage, hdu: FitsHdu, copy: Record<string, string>): HTMLElement[] {
  const info = hdu.image!;
  const format = (value: number) => (Number.isFinite(value) ? Number(value.toPrecision(6)).toString() : "—");
  const stats = el("div", "anyfile-fits-viewer__stats");
  const items: [string, string][] = [
    [copy.shape as string, `${image.width} × ${image.height}`],
    [copy.bitpix as string, String(image.bitpix)],
    [copy.min as string, format(image.min)],
    [copy.max as string, format(image.max)],
    [copy.mean as string, format(image.mean)],
    [copy.bscale as string, String(info.bscale)],
    [copy.bzero as string, String(info.bzero)],
  ];
  for (const [label, value] of items) stats.append(el("span", undefined, `${label}: ${value}`));
  return [stats];
}

function wcsNode(image: FitsHdu["image"], copy: Record<string, string>): HTMLElement {
  const wcs = image!.wcs!;
  const wrapper = el("section", "anyfile-fits-viewer__wcs");
  wrapper.append(el("h3", undefined, copy.wcsTitle as string));
  const list = el("dl", "anyfile-inspector__kv anyfile-inspector__kv--cards");
  const rows: [string, string | undefined][] = [
    [copy.ctype1 as string, wcs.ctype1],
    [copy.ctype2 as string, wcs.ctype2],
    [copy.crpix as string, wcs.crpix1 !== undefined ? `${wcs.crpix1}, ${wcs.crpix2 ?? "—"}` : undefined],
    [copy.crval as string, wcs.crval1 !== undefined ? `${wcs.crval1}, ${wcs.crval2 ?? "—"}` : undefined],
    [copy.cdelt as string, wcs.cdelt1 !== undefined ? `${wcs.cdelt1}, ${wcs.cdelt2 ?? "—"}` : undefined],
    [copy.cunit as string, wcs.cunit1],
    [copy.radesys as string, wcs.radesys],
    [copy.equinox as string, wcs.equinox !== undefined ? String(wcs.equinox) : undefined],
    [copy.cdMatrix as string, wcs.cdMatrix ? "CD1_1 …" : undefined],
  ];
  for (const [label, value] of rows) {
    if (!value) continue;
    list.append(el("dt", undefined, label), el("dd", undefined, value));
  }
  wrapper.append(list);
  return wrapper;
}

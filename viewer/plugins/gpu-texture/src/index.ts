import {
  abortError,
  isViewerAbortError,
  normalizeViewerError,
  ViewerError,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
} from "@anyfile/viewer-protocol";
import {
  CanvasSurface,
  InteractiveViewport,
  ResourceScope,
  type ViewTransform,
} from "@anyfile/viewer-rendering";
import { renderSurfaceToRgba8 } from "./decode-surface";
import { gpuTextureManifest } from "./manifest";
import { getGpuTextureCopy } from "./messages";
import type {
  DecodedSurface,
  GpuChannelMode,
  SurfaceSelection,
} from "./types";
import { createGpuTextureUi } from "./ui";
import { GpuTextureWorkerClient, type GpuTextureSession } from "./worker-client";

export type GpuTextureSessionFactory = (signal: AbortSignal) => GpuTextureSession;

function drawCheckerboard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cellSize: number,
): void {
  const step = Math.max(4, cellSize);
  ctx.fillStyle = "#262930";
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = "#363b45";
  for (let row = 0; row * step < h; row += 1) {
    const py = y + row * step;
    const ch = Math.min(step, y + h - py);
    for (let col = row % 2; col * step < w; col += 2) {
      const px = x + col * step;
      const cw = Math.min(step, x + w - px);
      ctx.fillRect(px, py, cw, ch);
    }
  }
}

export function createGpuTextureViewer(
  createSession: GpuTextureSessionFactory = (signal) => new GpuTextureWorkerClient(signal),
): FileViewerPlugin {
  return {
    manifest: gpuTextureManifest,

    async open(context: OpenViewerContext): Promise<ViewerController> {
      const { file, container, signal, locale, reportProgress, reportPreview } = context;
      if (signal.aborted) throw abortError();

      const copy = getGpuTextureCopy(locale);
      const session = createSession(signal);
      let disposed = false;

      const safeProgress = (stage: string, message: string) => {
        if (!disposed && !signal.aborted) {
          reportProgress({ stage, message });
        }
      };

      safeProgress("decoding", copy.decoding);

      let opened: Awaited<ReturnType<GpuTextureSession["open"]>>;
      try {
        opened = await session.open(file);
        if (signal.aborted) throw abortError();
      } catch (error) {
        session.dispose();
        if (signal.aborted || isViewerAbortError(error)) throw abortError();
        throw normalizeViewerError(error, "Unable to decode this GPU texture.");
      }

      const { info } = opened;
      const ui = createGpuTextureUi(copy);
      ui.populateFromInfo(info);

      if (!info.decodable || !opened.surface) {
        container.append(ui.root);
        const dispose = () => {
          if (disposed) return;
          disposed = true;
          signal.removeEventListener("abort", dispose);
          session.dispose();
          ui.root.remove();
        };
        signal.addEventListener("abort", dispose, { once: true });
        reportPreview?.({ outcome: "success", kind: "structure" });
        safeProgress("ready", copy.ready);
        return { dispose };
      }

      const resources = new ResourceScope();
      let currentSurface: DecodedSurface = opened.surface;
      let channelMode: GpuChannelMode = "rgba";
      let exposure = 0;
      let transform: ViewTransform = { scale: 1, rotation: 0, panX: 0, panY: 0 };
      let decodeToken = 0;

      const imageCanvas = document.createElement("canvas");
      imageCanvas.width = currentSurface.width;
      imageCanvas.height = currentSurface.height;
      const imageCtx = imageCanvas.getContext("2d");
      if (!imageCtx || !ui.canvas.getContext("2d")) {
        session.dispose();
        throw new ViewerError("unsupported-environment", "Canvas 2D is unavailable.");
      }

      let displayRgba = renderSurfaceToRgba8(currentSurface, channelMode, exposure);

      const uploadDisplayCanvas = () => {
        if (disposed) return;
        if (
          imageCanvas.width !== currentSurface.width ||
          imageCanvas.height !== currentSurface.height
        ) {
          imageCanvas.width = currentSurface.width;
          imageCanvas.height = currentSurface.height;
        }
        displayRgba = renderSurfaceToRgba8(currentSurface, channelMode, exposure);
        const imgData = new ImageData(
          new Uint8ClampedArray(displayRgba),
          currentSurface.width,
          currentSurface.height,
        );
        imageCtx.putImageData(imgData, 0, 0);
        surface.schedule();
      };

      const surface = new CanvasSurface(ui.canvas, ui.viewport, (ctx, w, h, dpr) => {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        ctx.save();
        ctx.translate(w / 2 + transform.panX, h / 2 + transform.panY);
        ctx.rotate((transform.rotation * Math.PI) / 180);
        ctx.scale(transform.scale, transform.scale);
        ctx.imageSmoothingEnabled = transform.scale < 2;
        const hw = currentSurface.width / 2;
        const hh = currentSurface.height / 2;
        drawCheckerboard(ctx, -hw, -hh, currentSurface.width, currentSurface.height, 8 / Math.max(0.25, transform.scale));
        ctx.drawImage(imageCanvas, -hw, -hh);
        ctx.restore();
      });

      const viewport = new InteractiveViewport(
        ui,
        currentSurface.width,
        currentSurface.height,
        (next) => {
          transform = next;
          surface.schedule();
        },
      );

      const getSelection = (): SurfaceSelection => {
        const mipLevel = Number.parseInt(ui.mipSelect.value, 10) || 0;
        const faceVal = ui.faceSelect.value;
        const cubemapCross = faceVal === "cross";
        const faceIndex = cubemapCross ? 0 : Number.parseInt(faceVal, 10) || 0;
        const layerIndex = Number.parseInt(ui.layerSelect.value, 10) || 0;
        const depthIndex = Number.parseInt(ui.depthSelect.value, 10) || 0;
        return { mipLevel, faceIndex, layerIndex, depthIndex, cubemapCross };
      };

      const reloadSurface = () => {
        if (disposed) return;
        const token = ++decodeToken;
        const selection = getSelection();
        ui.status.textContent = copy.decoding;
        void session
          .decode(selection)
          .then((nextSurface) => {
            if (disposed || token !== decodeToken) return;
            currentSurface = nextSurface;
            viewport.setContentSize(currentSurface.width, currentSurface.height);
            uploadDisplayCanvas();
            ui.status.textContent = `${info.format.label} · ${currentSurface.width}×${currentSurface.height} · Mip ${currentSurface.mipLevel}`;
          })
          .catch((error: unknown) => {
            if (disposed || token !== decodeToken || isViewerAbortError(error)) return;
            ui.status.textContent = copy.decodeError;
          });
      };

      resources.listen(ui.mipSelect, "change", () => {
        const mipLevel = Number.parseInt(ui.mipSelect.value, 10) || 0;
        const mip = info.mipLevels[mipLevel];
        if (mip) ui.updateDepthSelector(mip.depth);
        reloadSurface();
      });
      resources.listen(ui.faceSelect, "change", reloadSurface);
      resources.listen(ui.layerSelect, "change", reloadSurface);
      resources.listen(ui.depthSelect, "change", reloadSurface);

      resources.listen(ui.channelSelect, "change", () => {
        channelMode = ui.channelSelect.value as GpuChannelMode;
        uploadDisplayCanvas();
      });

      resources.listen(ui.exposureInput, "input", () => {
        exposure = Number.parseFloat(ui.exposureInput.value) || 0;
        ui.exposureOutput.textContent = `${exposure >= 0 ? "+" : ""}${exposure.toFixed(1)}`;
        uploadDisplayCanvas();
      });

      resources.listen(ui.viewport, "pointermove", (event) => {
        const e = event as PointerEvent;
        const rect = ui.viewport.getBoundingClientRect();
        const vx = e.clientX - rect.left;
        const vy = e.clientY - rect.top;
        const ix = Math.floor(
          (vx - (rect.width / 2 + transform.panX)) / transform.scale + currentSurface.width / 2,
        );
        const iy = Math.floor(
          (vy - (rect.height / 2 + transform.panY)) / transform.scale + currentSurface.height / 2,
        );
        if (ix < 0 || iy < 0 || ix >= currentSurface.width || iy >= currentSurface.height) {
          return;
        }
        const o = (iy * currentSurface.width + ix) * 4;
        if (currentSurface.isHdr && currentSurface.rgba32f) {
          const r = currentSurface.rgba32f[o] ?? 0;
          const g = currentSurface.rgba32f[o + 1] ?? 0;
          const b = currentSurface.rgba32f[o + 2] ?? 0;
          const a = currentSurface.rgba32f[o + 3] ?? 1;
          ui.status.textContent = `(${ix}, ${iy})  HDR RGBA(${r.toFixed(3)}, ${g.toFixed(3)}, ${b.toFixed(3)}, ${a.toFixed(3)})`;
        } else {
          const r = displayRgba[o] ?? 0;
          const g = displayRgba[o + 1] ?? 0;
          const b = displayRgba[o + 2] ?? 0;
          const a = displayRgba[o + 3] ?? 255;
          const hex = `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`.toUpperCase();
          ui.status.textContent = `(${ix}, ${iy})  RGBA(${r}, ${g}, ${b}, ${a})  ${hex}`;
        }
      });

      const dispose = () => {
        if (disposed) return;
        disposed = true;
        decodeToken += 1;
        signal.removeEventListener("abort", dispose);
        resources.dispose();
        viewport.dispose();
        surface.dispose();
        session.dispose();
        ui.root.remove();
      };

      signal.addEventListener("abort", dispose, { once: true });
      container.append(ui.root);
      uploadDisplayCanvas();
      ui.status.textContent = `${info.format.label} · ${currentSurface.width}×${currentSurface.height} · Mip 0`;

      reportPreview?.({ outcome: "success", kind: "static" });
      safeProgress("ready", copy.ready);

      return {
        dispose,
        async captureImage() {
          if (disposed) {
            throw new ViewerError("open-failed", "GPU texture viewer has been disposed.");
          }
          return new Promise<Blob>((resolve, reject) => {
            imageCanvas.toBlob((blob) => {
              if (blob) {
                resolve(blob);
              } else {
                reject(new ViewerError("open-failed", "Failed to capture GPU texture image."));
              }
            }, "image/png");
          });
        },
      };
    },
  };
}

export const gpuTextureViewer: FileViewerPlugin = createGpuTextureViewer();

export { gpuTextureManifest } from "./manifest";

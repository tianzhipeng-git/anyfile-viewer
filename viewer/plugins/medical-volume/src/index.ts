import {
  abortError,
  isViewerAbortError,
  ViewerError,
  type CaptureImageOptions,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
} from "@anyfile/viewer-protocol";
import { ResourceScope } from "@anyfile/viewer-rendering";
import { medicalVolumeManifest } from "./manifest";
import { getMedicalVolumeCopy } from "./messages";
import { getVoxelValue, voxelToPhysical } from "./parser";
import { parseVolumeInWorker } from "./worker-client";
import {
  getPlaneSliceCount,
  renderSliceRgba,
  renderTriPlanarCompositeRgba,
} from "./slice-renderer";
import type { ColormapId, VolumeData, VolumePlane, WindowLevel } from "./types";
import { createMedicalVolumeUi, type LayoutMode, type SlicePaneUi } from "./ui";

const WINDOW_PRESETS: Readonly<Record<string, WindowLevel>> = {
  brain: { center: 40, width: 80 },
  bone: { center: 300, width: 1500 },
  lung: { center: -600, width: 1500 },
  soft: { center: 40, width: 400 },
};

const PLANES: readonly VolumePlane[] = ["axial", "coronal", "sagittal"];

function drawSliceToCanvas(
  pane: SlicePaneUi,
  volume: VolumeData,
  cursor: readonly [number, number, number],
  windowLevel: WindowLevel,
  colormap: ColormapId,
  timeIndex: number,
  showCrosshair: boolean,
): void {
  const [cx, cy, cz] = cursor;
  const [, ny, nz] = volume.dims;
  const sliceIndex = pane.plane === "axial" ? cz : pane.plane === "coronal" ? cy : cx;
  const rendered = renderSliceRgba(volume, pane.plane, sliceIndex, windowLevel, colormap, timeIndex);

  const canvas = pane.canvas;
  if (canvas.width !== rendered.width || canvas.height !== rendered.height) {
    canvas.width = rendered.width;
    canvas.height = rendered.height;
  }

  // Preserve physical voxel aspect ratio via CSS aspect-ratio
  const physW = rendered.width * rendered.aspectX;
  const physH = rendered.height * rendered.aspectY;
  canvas.style.aspectRatio = `${physW} / ${physH}`;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  if (typeof ImageData !== "undefined") {
    const imgData = new ImageData(new Uint8ClampedArray(rendered.rgba), rendered.width, rendered.height);
    ctx.putImageData(imgData, 0, 0);
  }

  if (showCrosshair) {
    let hx = 0;
    let hy = 0;
    let colorH = "#3fb950";
    let colorV = "#d29922";

    if (pane.plane === "axial") {
      hx = cx + 0.5;
      hy = (ny - 1 - cy) + 0.5;
      colorH = "#3fb950"; // Coronal line
      colorV = "#d29922"; // Sagittal line
    } else if (pane.plane === "coronal") {
      hx = cx + 0.5;
      hy = (nz - 1 - cz) + 0.5;
      colorH = "#58a6ff"; // Axial line
      colorV = "#d29922"; // Sagittal line
    } else {
      hx = cy + 0.5;
      hy = (nz - 1 - cz) + 0.5;
      colorH = "#58a6ff"; // Axial line
      colorV = "#3fb950"; // Coronal line
    }

    ctx.save();
    ctx.lineWidth = Math.max(1, Math.min(rendered.width, rendered.height) / 160);
    ctx.globalAlpha = 0.75;

    ctx.strokeStyle = colorH;
    ctx.beginPath();
    ctx.moveTo(0, hy);
    ctx.lineTo(rendered.width, hy);
    ctx.stroke();

    ctx.strokeStyle = colorV;
    ctx.beginPath();
    ctx.moveTo(hx, 0);
    ctx.lineTo(hx, rendered.height);
    ctx.stroke();
    ctx.restore();
  }

  const total = getPlaneSliceCount(volume, pane.plane);
  pane.sliceBadge.textContent = `${sliceIndex + 1} / ${total}`;
  pane.slider.value = String(sliceIndex);
}

async function rgbaToPngBlob(
  width: number,
  height: number,
  data: Uint8ClampedArray<ArrayBuffer>,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx || typeof ImageData === "undefined") {
    throw new ViewerError("unsupported-environment", "Canvas 2D is unavailable for image capture.");
  }
  ctx.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return new Promise<Blob>((resolve, reject) => {
    if (typeof canvas.toBlob !== "function") {
      reject(new ViewerError("unsupported-environment", "Canvas toBlob is unavailable."));
      return;
    }
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new ViewerError("open-failed", "Failed to encode captured volume slice to PNG."));
    }, "image/png");
  });
}

export const medicalVolumeViewer: FileViewerPlugin = {
  manifest: medicalVolumeManifest,

  async open(context: OpenViewerContext): Promise<ViewerController> {
    const { file, relativePath, workspace, container, signal, locale, reportProgress, reportPreview } = context;
    const copy = getMedicalVolumeCopy(locale);
    const scope = new ResourceScope();
    let disposed = false;

    const dispose = () => {
      if (disposed) return;
      disposed = true;
      scope.dispose();
    };

    try {
      if (signal.aborted) throw abortError();
      scope.listen(signal, "abort", dispose, { once: true });
      reportProgress({ stage: "decoding", message: copy.loading });

      const volume = await parseVolumeInWorker(file, signal, { relativePath, workspace });
      if (signal.aborted || disposed) throw abortError();

      const ui = createMedicalVolumeUi(volume, copy);
      scope.add(() => ui.root.remove());
      container.append(ui.root);

      const [nx, ny, nz] = volume.dims;
      let cursor: [number, number, number] = [
        Math.floor(nx / 2),
        Math.floor(ny / 2),
        Math.floor(nz / 2),
      ];
      let windowLevel: WindowLevel = { ...volume.stats.defaultWindow };
      let colormap: ColormapId = "grayscale";
      let timeIndex = 0;
      let showCrosshair = true;
      let layout: LayoutMode = "mpr";

      const updateStatus = () => {
        const [cx, cy, cz] = cursor;
        const [px, py, pz] = voxelToPhysical(volume, cx, cy, cz);
        const val = getVoxelValue(volume, cx, cy, cz, timeIndex);
        const valText = typeof val === "number"
          ? val.toFixed(2)
          : `(${val.join(", ")})`;
        ui.statusReadout.textContent =
          `${copy.voxelLabel}: (${cx}, ${cy}, ${cz})  |  ` +
          `${copy.physicalLabel}: (${px.toFixed(1)}, ${py.toFixed(1)}, ${pz.toFixed(1)}) ${volume.spaceUnit}  |  ` +
          `${copy.valueLabel}: ${valText}`;
      };

      const renderAll = () => {
        if (disposed) return;
        for (const plane of PLANES) {
          drawSliceToCanvas(
            ui.panes[plane],
            volume,
            cursor,
            windowLevel,
            colormap,
            timeIndex,
            showCrosshair,
          );
        }
        updateStatus();
      };

      const applyLayout = (next: LayoutMode) => {
        layout = next;
        ui.grid.dataset.layout = next === "mpr" ? "mpr" : "single";
        for (const plane of PLANES) {
          ui.panes[plane].container.hidden = next !== "mpr" && next !== plane;
        }
      };

      const setCursorFromPointer = (pane: SlicePaneUi, event: PointerEvent) => {
        const rect = pane.canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const u = Math.max(0, Math.min(0.999999, (event.clientX - rect.left) / rect.width));
        const v = Math.max(0, Math.min(0.999999, (event.clientY - rect.top) / rect.height));

        if (pane.plane === "axial") {
          cursor = [Math.floor(u * nx), ny - 1 - Math.floor(v * ny), cursor[2]];
        } else if (pane.plane === "coronal") {
          cursor = [Math.floor(u * nx), cursor[1], nz - 1 - Math.floor(v * nz)];
        } else {
          cursor = [cursor[0], Math.floor(u * ny), nz - 1 - Math.floor(v * nz)];
        }
        renderAll();
      };

      // Bind pane interactions (slider, wheel, pointer drag)
      for (const plane of PLANES) {
        const pane = ui.panes[plane];
        scope.listen(pane.slider, "input", () => {
          const val = Number.parseInt(pane.slider.value, 10);
          if (!Number.isInteger(val)) return;
          if (plane === "axial") cursor = [cursor[0], cursor[1], val];
          else if (plane === "coronal") cursor = [cursor[0], val, cursor[2]];
          else cursor = [val, cursor[1], cursor[2]];
          renderAll();
        });

        scope.listen(pane.stage, "wheel", (event) => {
          event.preventDefault();
          const delta = (event as WheelEvent).deltaY > 0 ? 1 : -1;
          const max = getPlaneSliceCount(volume, plane) - 1;
          if (plane === "axial") {
            cursor = [cursor[0], cursor[1], Math.max(0, Math.min(max, cursor[2] + delta))];
          } else if (plane === "coronal") {
            cursor = [cursor[0], Math.max(0, Math.min(max, cursor[1] + delta)), cursor[2]];
          } else {
            cursor = [Math.max(0, Math.min(max, cursor[0] + delta)), cursor[1], cursor[2]];
          }
          renderAll();
        }, { passive: false });

        let dragging = false;
        scope.listen(pane.canvas, "pointerdown", (event) => {
          dragging = true;
          setCursorFromPointer(pane, event as PointerEvent);
        });
        scope.listen(pane.canvas, "pointermove", (event) => {
          if (dragging) setCursorFromPointer(pane, event as PointerEvent);
        });
        scope.listen(window, "pointerup", () => {
          dragging = false;
        });
      }

      // Bind toolbar controls
      scope.listen(ui.layoutSelect, "change", () => {
        applyLayout(ui.layoutSelect.value as LayoutMode);
      });

      scope.listen(ui.presetSelect, "change", () => {
        const key = ui.presetSelect.value;
        if (key === "auto") {
          windowLevel = { ...volume.stats.defaultWindow };
        } else if (key === "full") {
          const w = Math.max(1e-6, volume.stats.max - volume.stats.min);
          windowLevel = { center: (volume.stats.min + volume.stats.max) / 2, width: w };
        } else if (WINDOW_PRESETS[key]) {
          windowLevel = { ...WINDOW_PRESETS[key] };
        }
        ui.centerInput.value = windowLevel.center.toFixed(1);
        ui.widthInput.value = windowLevel.width.toFixed(1);
        renderAll();
      });

      const onWindowInput = () => {
        const center = ui.centerInput.valueAsNumber;
        const width = ui.widthInput.valueAsNumber;
        if (!Number.isFinite(center) || !Number.isFinite(width) || width <= 0) return;
        windowLevel = { center, width };
        renderAll();
      };
      scope.listen(ui.centerInput, "input", onWindowInput);
      scope.listen(ui.widthInput, "input", onWindowInput);

      scope.listen(ui.colormapSelect, "change", () => {
        colormap = ui.colormapSelect.value as ColormapId;
        renderAll();
      });

      scope.listen(ui.timeSlider, "input", () => {
        const nextT = Number.parseInt(ui.timeSlider.value, 10);
        if (!Number.isInteger(nextT)) return;
        timeIndex = Math.max(0, Math.min(volume.dimT - 1, nextT));
        ui.timeValue.textContent = `${timeIndex + 1} / ${volume.dimT}`;
        renderAll();
      });

      scope.listen(ui.crosshairBtn, "click", () => {
        showCrosshair = !showCrosshair;
        ui.crosshairBtn.setAttribute("aria-pressed", String(showCrosshair));
        renderAll();
      });

      scope.listen(ui.metadataBtn, "click", () => {
        const nextHidden = !ui.metadataDrawer.hidden;
        ui.metadataDrawer.hidden = nextHidden;
        ui.metadataBtn.setAttribute("aria-pressed", String(!nextHidden));
      });

      scope.listen(ui.resetBtn, "click", () => {
        cursor = [Math.floor(nx / 2), Math.floor(ny / 2), Math.floor(nz / 2)];
        windowLevel = { ...volume.stats.defaultWindow };
        colormap = "grayscale";
        timeIndex = 0;
        ui.presetSelect.value = "auto";
        ui.centerInput.value = windowLevel.center.toFixed(1);
        ui.widthInput.value = windowLevel.width.toFixed(1);
        ui.colormapSelect.value = "grayscale";
        ui.timeSlider.value = "0";
        ui.timeValue.textContent = `1 / ${volume.dimT}`;
        applyLayout("mpr");
        ui.layoutSelect.value = "mpr";
        renderAll();
      });

      applyLayout(layout);
      renderAll();

      if (signal.aborted || disposed) throw abortError();
      reportPreview?.({ outcome: "success", kind: "static" });

      return {
        dispose,
        async captureImage(options: CaptureImageOptions): Promise<Blob> {
          if (disposed || options.signal?.aborted) throw abortError();
          const target = options.target ?? "mpr";
          const match = /^(axial|coronal|sagittal)(?::(\d+))?$/.exec(target);
          if (match) {
            const plane = match[1] as VolumePlane;
            const max = getPlaneSliceCount(volume, plane) - 1;
            const idx = match[2] !== undefined
              ? Math.max(0, Math.min(max, Number.parseInt(match[2], 10)))
              : plane === "axial" ? cursor[2] : plane === "coronal" ? cursor[1] : cursor[0];
            const slice = renderSliceRgba(volume, plane, idx, windowLevel, colormap, timeIndex);
            return rgbaToPngBlob(slice.width, slice.height, slice.rgba);
          }
          const composite = renderTriPlanarCompositeRgba(
            volume,
            { axial: cursor[2], coronal: cursor[1], sagittal: cursor[0] },
            windowLevel,
            colormap,
            timeIndex,
            options.maxDimension,
          );
          return rgbaToPngBlob(composite.width, composite.height, composite.data);
        },
      };
    } catch (error) {
      dispose();
      if (signal.aborted || isViewerAbortError(error)) throw abortError();
      const code = error instanceof ViewerError ? error.code : "invalid-file";
      const message =
        code === "resource-limit"
          ? copy.limit
          : code === "missing-related-file"
            ? copy.missingRelated
            : code === "unsupported-environment"
              ? copy.environment
              : code === "invalid-file"
                ? copy.invalid
                : copy.failed;
      throw new ViewerError(code, message, { cause: error });
    }
  },
};

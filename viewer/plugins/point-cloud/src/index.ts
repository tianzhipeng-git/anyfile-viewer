import { BufferAttribute, BufferGeometry, Group, Points, PointsMaterial } from "three";
import { create3dViewer } from "@anyfile/rendering-3d";
import { ViewerError, abortError, selectMessages, type CaptureImageOptions, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { buildVertexColors, type PointColorMode } from "./colormap";
import { pointCloudManifest } from "./manifest";

interface WorkerSnapshot {
  error?: "resource-limit" | "invalid-file";
  positions: Float32Array;
  origin: [number, number, number];
  count: number;
  colors?: Float32Array;
  intensities?: Float32Array;
  intensityRange?: [number, number];
  done: boolean;
}

export const pointCloudViewer: FileViewerPlugin = {
  manifest: pointCloudManifest,
  async open({ container, file, signal, locale, reportPreview }) {
    const copy = selectMessages(locale, {
      en: {
        invalid: "Invalid or unsupported point cloud.",
        limit: "Point cloud exceeds its resource budget (2 GiB input; compressed LAZ/PCD input 128 MiB).",
        sample: "Representative sample",
        progress: "points read",
        colorLabel: "Color mode",
        modeRgb: "Color: RGB",
        modeIntensity: "Color: Intensity",
        modeElevation: "Color: Elevation",
        modeSolid: "Color: Solid",
      },
      "zh-CN": {
        invalid: "点云无效或使用了不支持的编码。",
        limit: "点云超过资源上限（输入 2 GiB；压缩 LAZ/PCD 输入 128 MiB）。",
        sample: "代表性抽样",
        progress: "个点已读取",
        colorLabel: "着色方式",
        modeRgb: "着色：RGB 颜色",
        modeIntensity: "着色：强度",
        modeElevation: "着色：高程",
        modeSolid: "着色：纯色",
      },
    });
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (file.size > (file.name.toLowerCase().endsWith(".laz") ? 128 * 1024 ** 2 : 2 * 1024 ** 3)) {
      throw new ViewerError("resource-limit", copy.limit);
    }
    const worker = new Worker(new URL("./points.worker.ts", import.meta.url), { type: "module" });
    let viewer: ReturnType<typeof create3dViewer> | undefined;
    let disposed = false;
    let opened = false;
    let streamDone = false;
    let rendered = false;
    let previewReported = false;
    let resolveLoadDone!: () => void;
    let rejectLoadDone!: (error: unknown) => void;
    const loadDone = new Promise<void>((resolve, reject) => {
      resolveLoadDone = resolve;
      rejectLoadDone = reject;
    });
    loadDone.catch(() => {});

    const maybeReportPreview = () => {
      if (!previewReported && rendered && streamDone && !disposed && !signal.aborted) {
        previewReported = true;
        reportPreview?.({ outcome: "success", kind: "static" });
      }
    };

    const geometry = new BufferGeometry();
    const material = new PointsMaterial({ color: 0x598eb5, size: 2, sizeAttenuation: false });
    const root = new Group();
    root.add(new Points(geometry, material));

    const status = document.createElement("div");
    status.setAttribute("role", "status");

    const colorSelect = document.createElement("select");
    colorSelect.setAttribute("aria-label", copy.colorLabel);
    colorSelect.style.cssText =
      "font:inherit;color:inherit;background:var(--viewer-background,#fff);border:1px solid var(--viewer-border,#ddd);border-radius:5px;padding:5px 6px;cursor:pointer";

    let colorMode: PointColorMode = "solid";
    let userSelectedMode = false;
    let latestData: WorkerSnapshot | undefined;
    let lastOptionsKey = "";

    const modeLabels: Record<PointColorMode, string> = {
      rgb: copy.modeRgb,
      intensity: copy.modeIntensity,
      elevation: copy.modeElevation,
      solid: copy.modeSolid,
    };

    const syncColorOptions = (hasRgb: boolean, hasIntensity: boolean) => {
      const modes: PointColorMode[] = [];
      if (hasRgb) modes.push("rgb");
      if (hasIntensity) modes.push("intensity");
      modes.push("elevation", "solid");
      const key = modes.join(",");
      if (key !== lastOptionsKey) {
        lastOptionsKey = key;
        colorSelect.replaceChildren();
        for (const mode of modes) {
          const opt = document.createElement("option");
          opt.value = mode;
          opt.textContent = modeLabels[mode];
          colorSelect.append(opt);
        }
      }
      if (!userSelectedMode) {
        colorMode = hasRgb ? "rgb" : hasIntensity ? "intensity" : "solid";
      } else if (!modes.includes(colorMode)) {
        colorMode = hasRgb ? "rgb" : hasIntensity ? "intensity" : "solid";
      }
      colorSelect.value = colorMode;
    };

    const applyColoring = (data: WorkerSnapshot) => {
      const vertexColors = buildVertexColors(data.positions, colorMode, data.colors, data.intensities, data.intensityRange);
      if (vertexColors) {
        geometry.setAttribute("color", new BufferAttribute(vertexColors, 3));
        material.vertexColors = true;
        material.color.setHex(0xffffff);
      } else {
        geometry.deleteAttribute("color");
        material.vertexColors = false;
        material.color.setHex(0x598eb5);
      }
      material.needsUpdate = true;
    };

    colorSelect.onchange = () => {
      if (disposed || !latestData) return;
      userSelectedMode = true;
      colorMode = colorSelect.value as PointColorMode;
      applyColoring(latestData);
      viewer?.refresh();
    };

    return new Promise((resolve, reject) => {
      const dispose = () => {
        if (disposed) return;
        disposed = true;
        worker.terminate();
        signal.removeEventListener("abort", abort);
        if (!streamDone) rejectLoadDone(new ViewerError("open-failed", "Point cloud viewer has been disposed."));
        if (viewer) viewer.dispose();
        else {
          geometry.dispose();
          material.dispose();
        }
      };
      const abort = () => {
        dispose();
        if (!opened) reject(new DOMException("Aborted", "AbortError"));
      };
      const fail = (error: unknown) => {
        worker.terminate();
        if (!streamDone) rejectLoadDone(error);
        if (opened && viewer) {
          status.textContent = copy.invalid;
          status.setAttribute("role", "alert");
        } else {
          dispose();
          reject(error);
        }
      };
      const captureImage = async (options: CaptureImageOptions): Promise<Blob> => {
        if (options.signal?.aborted) throw abortError();
        if (disposed || signal.aborted) throw new ViewerError("open-failed", "Point cloud viewer has been disposed.");
        if (!streamDone) {
          await new Promise<void>((res, rej) => {
            const onAbort = () => rej(abortError());
            options.signal?.addEventListener("abort", onAbort, { once: true });
            loadDone.then(
              () => {
                options.signal?.removeEventListener("abort", onAbort);
                res();
              },
              (error) => {
                options.signal?.removeEventListener("abort", onAbort);
                rej(error);
              },
            );
          });
        }
        if (options.signal?.aborted) throw abortError();
        if (disposed || signal.aborted || !viewer) throw new ViewerError("open-failed", "Point cloud viewer has been disposed.");
        return viewer.captureImage(options);
      };
      signal.addEventListener("abort", abort, { once: true });
      worker.onmessage = ({ data }: { data: WorkerSnapshot }) => {
        if (disposed) return;
        try {
          if (data.error) throw new ViewerError(data.error, data.error === "resource-limit" ? copy.limit : copy.invalid);
          latestData = data;
          geometry.dispose();
          geometry.setAttribute("position", new BufferAttribute(data.positions, 3));
          syncColorOptions(Boolean(data.colors), Boolean(data.intensities && data.intensityRange));
          applyColoring(data);
          geometry.boundingBox = null;
          geometry.boundingSphere = null;
          root.userData.origin = data.origin;
          if (!viewer) {
            viewer = create3dViewer(container, { root, up: "z", description: copy.sample }, locale, file.name, () => {
              rendered = true;
              maybeReportPreview();
            });
            (viewer.root.querySelector(".r3-tools") ?? viewer.root).append(colorSelect);
            viewer.root.append(status);
          } else {
            viewer.refresh();
          }
          status.textContent = `${data.count.toLocaleString(locale)} ${copy.progress} · ${Math.min(data.count, 200_000).toLocaleString(locale)}`;
          if (data.done) {
            streamDone = true;
            worker.terminate();
            resolveLoadDone();
            maybeReportPreview();
          }
          if (!opened) {
            opened = true;
            resolve({ dispose, captureImage });
          }
        } catch (error) {
          fail(error);
        }
      };
      worker.onerror = () => fail(new ViewerError("invalid-file", copy.invalid));
      if (signal.aborted) return abort();
      worker.postMessage(file);
    });
  },
};

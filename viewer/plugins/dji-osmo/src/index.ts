import {
  ViewerError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
  abortError,
} from "@anyfile/viewer-protocol";

import { decodeDjiOsmoCover } from "./cover-image";
import { decodeDjiOsmoPhoto } from "./image-source";
import { inspectDjiOsmoFile } from "./inspection";
import { djiOsmoManifest } from "./manifest";
import { DjiOsmoPanoramaRenderer } from "./panorama-renderer";
import { DjiOsmoPlayback } from "./playback";

import {
  createDjiOsmoViewerElements,
  djiOsmoUiCopy,
  showDegradedVideoPreview,
  showFatalError,
  type DjiOsmoViewerElements,
} from "./ui";

function copyFor(locale: OpenViewerContext["locale"]) {
  return selectMessages(locale, {
    en: { reading: "Inspecting the DJI Osmo file…", decoding: "Decoding the panorama…", loading: "Loading the 360° video…", ready: "Panorama opened", invalid: "This is not a valid supported DJI Osmo file.", unsupported: "This browser cannot provide the WebGL, WebCodecs, HEVC or audio features required for this panorama.", resource: "This panorama exceeds the current device's safe graphics limits.", failed: "The DJI Osmo panorama could not be opened." },
    "zh-CN": { reading: "正在检查 DJI Osmo 文件…", decoding: "正在解码全景照片…", loading: "正在加载 360° 视频…", ready: "全景已打开", invalid: "文件不是有效且受支持的 DJI Osmo 文件。", unsupported: "当前浏览器缺少此全景所需的 WebGL、WebCodecs、HEVC 或音频能力。", resource: "此全景超过当前设备的安全图形资源限制。", failed: "无法打开 DJI Osmo 全景。" },
  });
}

async function openDjiOsmo(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, reportProgress, signal } = context;
  const copy = copyFor(context.locale);
  let elements: DjiOsmoViewerElements | undefined;
  let renderer: DjiOsmoPanoramaRenderer | undefined;
  let bitmap: ImageBitmap | undefined;
  let playback: DjiOsmoPlayback | undefined;
  let resetListener: (() => void) | undefined;
  let disposed = false;

  const releaseResources = () => {
    void playback?.dispose();
    playback = undefined;
    renderer?.dispose();
    renderer = undefined;
    bitmap?.close();
    bitmap = undefined;
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    if (resetListener && elements) elements.reset.removeEventListener("click", resetListener);
    resetListener = undefined;
    releaseResources();
    elements?.root.remove();
    elements = undefined;
  };
  const failActive = (message: string) => {
    if (disposed || !elements) return;
    context.reportPreview?.({ outcome: "failure", reason: "open-failed" });
    const activeElements = elements;
    releaseResources();
    showFatalError(activeElements, message);
  };

  try {
    if (signal.aborted) throw abortError();
    reportProgress({ stage: "reading", message: copy.reading, loaded: 0, total: file.size });
    const inspection = await inspectDjiOsmoFile({ file, signal });
    if (!inspection) throw new ViewerError("invalid-file", copy.invalid);
    if (signal.aborted) throw abortError();
    elements = createDjiOsmoViewerElements(file.name, inspection, context.locale);
    container.append(elements.root);
    signal.addEventListener("abort", dispose, { once: true });
    renderer = new DjiOsmoPanoramaRenderer(elements.canvas, elements.viewport, copy.unsupported, copy.resource, (error) => failActive(error.message));
    resetListener = () => renderer?.reset();
    elements.reset.addEventListener("click", resetListener);
    if (inspection.kind === "photo") {
      reportProgress({ stage: "decoding-image", message: copy.decoding });
      bitmap = await decodeDjiOsmoPhoto(file, renderer.textureLimit, signal, copy.invalid, copy.unsupported);
      renderer.setEquirectangularSource(bitmap, bitmap.width, bitmap.height);
    } else {
      reportProgress({ stage: "loading-media", message: copy.loading });
      try {
        playback = await DjiOsmoPlayback.open(file, inspection, renderer, elements, djiOsmoUiCopy(context.locale), signal);
        playback.onPlayback = () => context.reportPreview?.({ outcome: "success", kind: "video_playback" });
        playback.onFailure = () => context.reportPreview?.({ outcome: "failure", reason: "open-failed" });
      } catch (error) {
        if (!(error instanceof ViewerError) || error.code !== "unsupported-environment") throw error;
        if (signal.aborted) throw abortError();
        renderer.dispose();
        renderer = undefined;
        if (inspection.cover) {
          try {
            bitmap = await decodeDjiOsmoCover(file, inspection.cover, signal, copy.invalid, copy.unsupported);
          } catch {
            if (signal.aborted) throw abortError();
            bitmap = undefined;
          }
        }
        showDegradedVideoPreview(elements, inspection, context.locale, bitmap);
        bitmap?.close();
        bitmap = undefined;
        if (signal.aborted) throw abortError();
        reportProgress({ stage: "ready", message: copy.ready });
        context.reportPreview?.({ outcome: "success", kind: "static" });
        return { dispose };
      }
    }
    if (signal.aborted) throw abortError();
    reportProgress({ stage: "ready", message: copy.ready });
    context.reportPreview?.({ outcome: "success", kind: inspection.kind === "photo" ? "static" : "video_frame" });
    return { dispose };
  } catch (error) {
    dispose();
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    if (error instanceof ViewerError) {
      const message = error.code === "invalid-file" ? copy.invalid
        : error.code === "unsupported-environment" ? copy.unsupported
          : error.code === "resource-limit" ? copy.resource
            : copy.failed;
      throw new ViewerError(error.code, message, { cause: error });
    }
    throw new ViewerError("open-failed", copy.failed, { cause: error });
  }
}

export const djiOsmoViewer: FileViewerPlugin = { manifest: djiOsmoManifest, open: openDjiOsmo };

export { djiOsmoManifest } from "./manifest";

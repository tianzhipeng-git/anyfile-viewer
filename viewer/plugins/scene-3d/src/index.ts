import { create3dViewer, disposeObject } from "@anyfile/rendering-3d";
import { runWorkerTask } from "@anyfile/runtime-assets";
import {
  abortError,
  selectMessages,
  ViewerError,
  type CaptureImageOptions,
  type FileViewerPlugin,
  type Locale,
} from "@anyfile/viewer-protocol";
import { scene3dManifest } from "./manifest";
import { createSplatRenderObject } from "./splat-renderer";
import { SCENE_3D_LIMITS, type DecodedScene3d } from "./types";
import { composeUsdScene } from "./usd-composer";

function formatUnits(metersPerUnit: number | undefined): string | undefined {
  if (!metersPerUnit) return undefined;
  if (Math.abs(metersPerUnit - 1) < 1e-4) return "m";
  if (Math.abs(metersPerUnit - 0.01) < 1e-5) return "cm";
  if (Math.abs(metersPerUnit - 0.001) < 1e-6) return "mm";
  if (Math.abs(metersPerUnit - 0.0254) < 1e-5) return "in";
  return `${metersPerUnit} m/unit`;
}

function decodeInWorker(file: File, signal: AbortSignal): Promise<DecodedScene3d> {
  return runWorkerTask<{ file: File }, DecodedScene3d>({
    createWorker: () => new Worker(new URL("./scene.worker.ts", import.meta.url), { type: "module" }),
    request: { file },
    signal,
    timeoutMs: SCENE_3D_LIMITS.decodeTimeoutMs,
    timeoutError: { code: "resource-limit", message: "3D scene decoding timed out." },
    workerError: { code: "invalid-file", message: "3D scene worker failed." },
  });
}

function describeDecoded(decoded: DecodedScene3d, locale: Locale): string {
  const copy = selectMessages(locale, {
    en: {
      splats: "Gaussian splats",
      sampled: "sampled from",
      sh: "SH",
      textures: "textures",
    },
    "zh-CN": {
      splats: "个高斯泼溅点",
      sampled: "抽样自",
      sh: "球谐阶数",
      textures: "张纹理",
    },
  });

  if (decoded.type === "splat") {
    const { cloud } = decoded;
    const parts = [
      `${cloud.count.toLocaleString(locale)} ${copy.splats}`,
      cloud.kind === "spz" ? `SPZ v${cloud.version ?? 2}` : "SPLAT",
    ];
    if (cloud.count < cloud.totalCount) {
      parts.push(`${copy.sampled} ${cloud.totalCount.toLocaleString(locale)}`);
    }
    if (cloud.shDegree > 0) {
      parts.push(`${copy.sh} ${cloud.shDegree}`);
    }
    return parts.join(" · ");
  }

  const { scene } = decoded;
  const parts = [scene.kind.toUpperCase()];
  if (scene.textures.length > 0) {
    parts.push(`${scene.textures.length} ${copy.textures}`);
  }
  return parts.join(" · ");
}

export const scene3dViewer: FileViewerPlugin = {
  manifest: scene3dManifest,
  async open({ container, file, signal, locale, reportProgress, reportPreview }) {
    const copy = selectMessages(locale, {
      en: {
        limit: "The 3D scene exceeds the viewer resource budget (256 MiB input).",
        reading: "Decoding 3D scene…",
        composing: "Building 3D scene…",
      },
      "zh-CN": {
        limit: "3D 场景超过查看器资源上限（输入 256 MiB）。",
        reading: "正在解码 3D 场景…",
        composing: "正在构建 3D 场景…",
      },
    });

    if (signal.aborted) throw abortError();
    if (file.size > SCENE_3D_LIMITS.maxInputBytes) {
      throw new ViewerError("resource-limit", copy.limit);
    }

    reportProgress?.({ stage: "reading", message: copy.reading });
    const decoded = await decodeInWorker(file, signal);
    if (signal.aborted) throw abortError();

    reportProgress?.({ stage: "rendering", message: copy.composing });

    let viewer: ReturnType<typeof create3dViewer> | undefined;
    let disposeExtra: (() => void) | undefined;
    let disposed = false;
    let previewReported = false;

    const reportSuccessOnce = () => {
      if (!previewReported && !disposed && !signal.aborted) {
        previewReported = true;
        reportPreview?.({ outcome: "success", kind: "static" });
      }
    };

    try {
      if (decoded.type === "usd") {
        const group = await composeUsdScene(decoded.scene, { decodeTextures: true, signal });
        if (signal.aborted) {
          disposeObject(group);
          throw abortError();
        }
        viewer = create3dViewer(
          container,
          {
            root: group,
            up: decoded.scene.upAxis,
            units: formatUnits(decoded.scene.metersPerUnit),
            description: describeDecoded(decoded, locale),
          },
          locale,
          file.name,
          reportSuccessOnce,
        );
      } else {
        const splatObj = createSplatRenderObject(decoded.cloud);
        disposeExtra = splatObj.disposeTextures;
        viewer = create3dViewer(
          container,
          {
            root: splatObj.group,
            up: "y",
            description: describeDecoded(decoded, locale),
          },
          locale,
          file.name,
          reportSuccessOnce,
        );
      }
    } catch (error) {
      disposeExtra?.();
      throw error;
    }

    const dispose = () => {
      if (disposed) return;
      disposed = true;
      signal.removeEventListener("abort", onAbort);
      viewer?.dispose();
      disposeExtra?.();
    };
    const onAbort = () => dispose();
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) {
      dispose();
      throw abortError();
    }

    const captureImage = (options: CaptureImageOptions): Promise<Blob> => {
      if (options.signal?.aborted) return Promise.reject(abortError());
      if (disposed || signal.aborted || !viewer) {
        return Promise.reject(new ViewerError("open-failed", "3D scene viewer has been disposed."));
      }
      return viewer.captureImage(options);
    };

    return { dispose, captureImage };
  },
};

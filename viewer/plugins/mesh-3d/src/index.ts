import { create3dViewer, disposeObject, type Rendering3dDocument } from "@anyfile/rendering-3d";
import { ViewerError, selectMessages, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { mesh3dManifest } from "./manifest";

function inputLimitMiBFor(ext: string | undefined): number {
  if (ext === "skp") return 512;
  if (ext === "obj") return 256;
  return 128;
}

async function workerSource(file: File): Promise<Blob | ArrayBuffer> {
  return file instanceof Blob ? file : (file as File).arrayBuffer();
}

export const mesh3dViewer: FileViewerPlugin = {
  manifest: mesh3dManifest,
  async open(context) {
    const { signal, locale, file } = context;
    const ext = file.name.split(".").pop()?.toLowerCase();
    const inputLimitMiB = inputLimitMiBFor(ext);
    const copy = selectMessages(locale, {
      en: { loading: "Reading 3D geometry…", invalid: "The model is invalid or uses unsupported features.", inputLimit: `The model file exceeds the ${inputLimitMiB} MiB input limit.`, limit: "The model exceeds a geometry, material, texture or parser memory limit.", runtime: "The 3D parser runtime encountered an unexpected error." },
      "zh-CN": { loading: "正在读取三维几何…", invalid: "模型无效或使用了暂不支持的特性。", inputLimit: `模型文件超过 ${inputLimitMiB} MiB 输入上限。`, limit: "模型超过几何、材质、纹理或解析器内存资源上限。", runtime: "三维解析运行时发生意外错误。" },
    });
    let document: Rendering3dDocument | undefined; let viewer: ReturnType<typeof create3dViewer> | undefined; let disposed = false;
    const dispose = () => { if (disposed) return; disposed = true; signal.removeEventListener("abort", dispose); if (viewer) viewer.dispose(); else if (document) disposeObject(document.root); };
    try {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (file.size > inputLimitMiB * 1024 * 1024) throw new ViewerError("resource-limit", copy.inputLimit);
      context.reportProgress({ stage: "parsing", message: copy.loading });
      switch (ext) {
        case "stl": {
          const bytes = await file.arrayBuffer();
          if (signal.aborted) throw new DOMException("Aborted", "AbortError");
          document = await (await import("./stl-adapter")).loadStl(bytes, signal);
          break;
        }
        case "off":
          document = await (await import("./off")).loadOff(await workerSource(file), signal);
          break;
        case "ply":
          document = await (await import("./ply")).loadPly(await workerSource(file), signal);
          break;
        case "obj":
          document = await (await import("./obj")).loadObj(await workerSource(file), context);
          break;
        case "glb": case "gltf":
          document = await (await import("./gltf")).loadGltf(await workerSource(file), context);
          break;
        case "fbx": case "dae":
          document = await (await import("./scene-adapter")).loadScene(await workerSource(file), ext, context);
          break;
        case "skp":
          document = await (await import("./skp-adapter")).loadSkp(await workerSource(file), context);
          break;
        default: throw new Error("Unsupported extension");
      }
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      viewer = create3dViewer(context.container, document, locale, file.name, () => {
        if (!disposed && !signal.aborted) context.reportPreview?.({ outcome: "success", kind: "static" });
      });
      signal.addEventListener("abort", dispose, { once: true });
      return { dispose, captureImage: (options) => viewer!.captureImage(options) };
    } catch (error) {
      dispose();
      if (error instanceof ViewerError || (error instanceof DOMException && error.name === "AbortError")) throw error;
      if (error instanceof ReferenceError) {
        throw new ViewerError("runtime-unavailable", error.message || copy.runtime, { cause: error });
      }
      throw new ViewerError(error instanceof RangeError ? "resource-limit" : "invalid-file", error instanceof RangeError ? copy.limit : copy.invalid, { cause: error });
    }
  },
};

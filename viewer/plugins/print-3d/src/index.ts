import { create3dViewer, disposeObject, type Rendering3dDocument } from "@anyfile/rendering-3d";
import { ViewerError, selectMessages, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { print3dManifest } from "./manifest";

function inputLimitMiBFor(ext: string | undefined): number {
  return ext === "3mf" ? 32 : 16;
}

export const print3dViewer: FileViewerPlugin = {
  manifest: print3dManifest,
  async open(context) {
    const { signal, locale, file } = context;
    const ext = file.name.split(".").pop()?.toLowerCase();
    const inputLimitMiB = inputLimitMiBFor(ext);
    const copy = selectMessages(locale, {
      en: {
        loading: "Reading 3D geometry…",
        invalid: "The model is invalid or uses unsupported features.",
        inputLimit: `The model file exceeds the ${inputLimitMiB} MiB input limit.`,
        limit: "The model exceeds a geometry, XML, or archive resource limit.",
      },
      "zh-CN": {
        loading: "正在读取三维几何…",
        invalid: "模型无效或使用了暂不支持的特性。",
        inputLimit: `模型文件超过 ${inputLimitMiB} MiB 输入上限。`,
        limit: "模型超过几何、XML 或归档资源上限。",
      },
    });
    let document: Rendering3dDocument | undefined; let viewer: ReturnType<typeof create3dViewer> | undefined; let disposed = false;
    const dispose = () => { if (disposed) return; disposed = true; signal.removeEventListener("abort", dispose); if (viewer) viewer.dispose(); else if (document) disposeObject(document.root); };
    try {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (file.size > inputLimitMiB * 1024 * 1024) throw new ViewerError("resource-limit", copy.inputLimit);
      context.reportProgress({ stage: "parsing", message: copy.loading });
      if (ext === "3mf") {
        document = await (await import("./three-mf")).load3mf(file, signal);
      } else if (ext === "amf") {
        const bytes = await file.arrayBuffer();
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        document = (await import("./amf")).loadAmf(new TextDecoder().decode(bytes));
      } else {
        throw new Error("Unsupported extension");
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
      throw new ViewerError(error instanceof RangeError ? "resource-limit" : "invalid-file", error instanceof RangeError ? copy.limit : copy.invalid, { cause: error });
    }
  },
};

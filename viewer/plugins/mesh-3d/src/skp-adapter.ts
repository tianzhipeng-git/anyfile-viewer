import { ViewerError, selectMessages, type OpenViewerContext } from "@anyfile/viewer-protocol";
import { loadGltf } from "./gltf";
import { skpLimitMessage } from "./skp-limits";

const SKP_TIMEOUT_MS = 120_000;

export async function loadSkp(source: Blob | ArrayBuffer, context: OpenViewerContext) {
  const { signal } = context;
  const { glb, texturesOmitted } = await new Promise<{ glb: ArrayBuffer; texturesOmitted: boolean }>((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
    const worker = new Worker(new URL("./skp.worker.ts", import.meta.url), { type: "module" });
    const cleanup = () => { clearTimeout(timeout); signal.removeEventListener("abort", abort); worker.terminate(); };
    const abort = () => { cleanup(); reject(new DOMException("Aborted", "AbortError")); };
    const timeout = setTimeout(() => { cleanup(); reject(new ViewerError("resource-limit", skpLimitMessage(context.locale, { metric: "time", actual: 120, limit: 120, unit: "s" }))); }, SKP_TIMEOUT_MS);
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }) => {
      cleanup();
      if (data.error === "resource-limit") reject(new ViewerError("resource-limit", data.detail ? skpLimitMessage(context.locale, data.detail) : selectMessages(context.locale, { en: "The SketchUp parser exhausted its memory or recursion capacity.", "zh-CN": "SketchUp 解析器耗尽了内存或递归容量。" })));
      else if (data.error) reject(new Error("Invalid SKP"));
      else resolve({ glb: data.result, texturesOmitted: Boolean(data.texturesOmitted) });
    };
    worker.onerror = () => { cleanup(); reject(new Error("SKP worker failed")); };
    try {
      if (source instanceof ArrayBuffer) worker.postMessage(source, [source]);
      else worker.postMessage(source);
    } catch (error) { cleanup(); reject(error); }
  });
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  const document = await loadGltf(glb, context);
  const note = selectMessages(context.locale, {
    en: "SketchUp geometry preview; annotations, styles and saved views are not reproduced.",
    "zh-CN": "SketchUp 几何预览；不复现标注、样式与保存视图。",
  });
  const textureNote = texturesOmitted ? selectMessages(context.locale, {
    en: "Textures were omitted to stay within memory limits; material colors remain visible.",
    "zh-CN": "模型纹理超出内存预算已省略；材质颜色与几何仍可查看。",
  }) : undefined;
  return { ...document, description: [note, textureNote, document.description].filter(Boolean).join(" ") };
}

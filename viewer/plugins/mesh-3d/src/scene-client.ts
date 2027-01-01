import { ViewerError } from "@anyfile/viewer-protocol";
import type { SceneData } from "./scene-types";
export function readScene(input: Blob | ArrayBuffer, format: "fbx" | "dae", signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<SceneData>((resolve, reject) => {
    const worker = new Worker(new URL("./scene.worker.ts", import.meta.url), { type: "module" });
    const cleanup = () => { clearTimeout(timeout); signal.removeEventListener("abort", abort); worker.onmessage = worker.onerror = null; worker.terminate(); };
    const abort = () => { cleanup(); reject(new DOMException("Aborted", "AbortError")); };
    const timeout = setTimeout(() => { cleanup(); reject(new RangeError("Scene parser time budget")); }, 120_000);
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }) => {
      cleanup();
      if (data.error === "resource-limit") reject(new RangeError("Scene parser budget"));
      else if (data.error === "runtime-unavailable") reject(new ViewerError("runtime-unavailable", data.message || "Scene parser runtime error"));
      else if (data.error) reject(new Error(data.message || "Invalid scene"));
      else resolve(data.result);
    };
    worker.onerror = (event) => { cleanup(); reject(new ViewerError("runtime-unavailable", event?.message || "Scene parser failed")); };
    try {
      if (input instanceof ArrayBuffer) worker.postMessage({ bytes: input, format }, [input]);
      else worker.postMessage({ source: input, format });
    } catch (error) { cleanup(); reject(error); }
  });
}

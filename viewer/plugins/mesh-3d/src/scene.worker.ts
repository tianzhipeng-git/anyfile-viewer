import { DOMParser } from "linkedom/worker";
import { parseSceneWithTransferables } from "./scene-parse";
import { classifyWorkerError } from "./worker-error";
// Workers lack the XML DOM API required by the COLLADA parser.
globalThis.DOMParser = DOMParser as unknown as typeof globalThis.DOMParser;
self.onmessage = async ({ data }: MessageEvent<{ source?: Blob; bytes?: ArrayBuffer; format: "fbx" | "dae" }>) => {
  try {
    const input = data.source ?? data.bytes;
    if (!input) throw new Error("Missing scene input");
    const { result, transferables } = await parseSceneWithTransferables(input, data.format);
    self.postMessage({ result }, { transfer: transferables });
  } catch (error) {
    const classified = classifyWorkerError(error);
    self.postMessage({ error: classified.code, message: classified.message });
  }
};

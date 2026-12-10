import { parseSkpForViewer } from "./skp";
import { SkpLimitError } from "./skp-limits";

self.onmessage = async ({ data }: MessageEvent<Blob | ArrayBuffer>) => {
  try {
    const buffer = data instanceof Blob ? await data.arrayBuffer() : data;
    const { glb, texturesOmitted } = parseSkpForViewer(buffer);
    self.postMessage({ result: glb, texturesOmitted }, { transfer: [glb] });
  } catch (error) {
    self.postMessage({ error: error instanceof RangeError ? "resource-limit" : "invalid-file", detail: error instanceof SkpLimitError ? error.detail : undefined });
  }
};

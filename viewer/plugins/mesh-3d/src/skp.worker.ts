import { collectSkpTransferables, isSkpLimitErrorMessage, parseSkpForViewer } from "./skp";
import { SkpLimitError } from "./skp-limits";
import { classifyWorkerError } from "./worker-error";

const PROGRESS_THROTTLE_MS = 150;

self.onmessage = async ({ data }: MessageEvent<Blob | ArrayBuffer>) => {
  try {
    const buffer = data instanceof Blob ? await data.arrayBuffer() : data;
    let lastProgressAt = 0;
    const scene = parseSkpForViewer(buffer, (info) => {
      const now = Date.now();
      if (now - lastProgressAt < PROGRESS_THROTTLE_MS) return;
      lastProgressAt = now;
      self.postMessage({ type: "progress", stage: info.stage, current: info.current, total: info.total });
    });
    const transfer = collectSkpTransferables(scene);
    self.postMessage({ type: "done", scene }, { transfer });
  } catch (error) {
    const isLimit = error instanceof RangeError
      || (error instanceof Error && isSkpLimitErrorMessage(error.message));
    const classified = classifyWorkerError(error, isLimit);
    self.postMessage({
      type: "error",
      error: classified.code,
      message: classified.message,
      detail: error instanceof SkpLimitError ? error.detail : undefined,
    });
  }
};

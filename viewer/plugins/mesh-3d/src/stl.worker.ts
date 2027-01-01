import { parseStl } from "./stl";
import { classifyWorkerError } from "./worker-error";
self.onmessage = (event: MessageEvent<ArrayBuffer>) => {
  try { const result = parseStl(event.data); self.postMessage({ result }, { transfer: [result.positions.buffer] }); }
  catch (error) {
    const classified = classifyWorkerError(error);
    self.postMessage({ error: classified.code, message: classified.message });
  }
};

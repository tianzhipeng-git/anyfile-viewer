import { decodeDxfBytes } from "./read";
import { parseCadScene } from "./scene";
self.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
  try { self.postMessage({ scene: parseCadScene(decodeDxfBytes(new Uint8Array(data))) }); }
  catch (error) { self.postMessage({ error: error instanceof RangeError ? "resource-limit" : "invalid-file" }); }
};

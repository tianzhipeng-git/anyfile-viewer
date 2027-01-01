import { classifyWorkerError } from "./worker-error";

type MeshFormat = "obj" | "off" | "ply" | "gltf";

interface ParseRequest {
  type: "parse";
  format: MeshFormat;
  source?: Blob;
  bytes?: ArrayBuffer;
}

interface BufferResponse {
  type: "buffer";
  id: number;
  bytes?: ArrayBuffer;
  error?: string;
}

type WorkerInMessage = ParseRequest | BufferResponse;

let nextBufferId = 1;
const pendingBuffers = new Map<number, { resolve: (buf: ArrayBuffer) => void; reject: (err: Error) => void }>();

function requestExternalBuffer(uri: string): Promise<ArrayBuffer> {
  const id = nextBufferId++;
  return new Promise<ArrayBuffer>((resolve, reject) => {
    pendingBuffers.set(id, { resolve, reject });
    self.postMessage({ type: "need-buffer", id, uri });
  });
}

self.onmessage = async ({ data }: MessageEvent<WorkerInMessage>) => {
  if (data.type === "buffer") {
    const pending = pendingBuffers.get(data.id);
    if (!pending) return;
    pendingBuffers.delete(data.id);
    if (data.error || !data.bytes) pending.reject(new Error(data.error ?? "Missing buffer"));
    else pending.resolve(data.bytes);
    return;
  }

  try {
    const input = data.source ?? data.bytes;
    if (!input) throw new Error("Missing mesh input");

    let out: { result: unknown; transferables: Transferable[] };
    switch (data.format) {
      case "obj": {
        const { parseObjStreaming } = await import("./obj-parse");
        out = await parseObjStreaming(input);
        break;
      }
      case "off": {
        const { parseOffStreaming } = await import("./off-parse");
        out = await parseOffStreaming(input);
        break;
      }
      case "ply": {
        const { parsePlyStreaming } = await import("./ply-parse");
        out = await parsePlyStreaming(input);
        break;
      }
      case "gltf": {
        const { parseGltfStreaming } = await import("./gltf-parse");
        out = await parseGltfStreaming(input, requestExternalBuffer);
        break;
      }
    }
    self.postMessage({ type: "done", result: out.result }, { transfer: out.transferables });
  } catch (error) {
    const classified = classifyWorkerError(error);
    self.postMessage({
      type: "error",
      code: classified.code,
      message: classified.message,
    });
  }
};

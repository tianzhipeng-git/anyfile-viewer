import { ViewerError } from "@anyfile/viewer-protocol";

export type MeshWorkerFormat = "obj" | "off" | "ply" | "gltf";

export interface MeshWorkerOptions {
  resolveBuffer?: (uri: string) => Promise<ArrayBuffer>;
  timeoutMs?: number;
}

async function parseDirect<T>(
  format: MeshWorkerFormat,
  input: Blob | ArrayBuffer,
  options: MeshWorkerOptions,
): Promise<T> {
  switch (format) {
    case "obj": {
      const { parseObjStreaming } = await import("./obj-parse");
      return (await parseObjStreaming(input)).result as T;
    }
    case "off": {
      const { parseOffStreaming } = await import("./off-parse");
      return (await parseOffStreaming(input)).result as T;
    }
    case "ply": {
      const { parsePlyStreaming } = await import("./ply-parse");
      return (await parsePlyStreaming(input)).result as T;
    }
    case "gltf": {
      const { parseGltfStreaming } = await import("./gltf-parse");
      const resolveBuffer = options.resolveBuffer ?? (() => Promise.reject(new Error("External buffers unsupported")));
      return (await parseGltfStreaming(input, resolveBuffer)).result as T;
    }
  }
}

export function parseInMeshWorker<T>(
  format: MeshWorkerFormat,
  input: Blob | ArrayBuffer,
  signal: AbortSignal,
  options: MeshWorkerOptions = {},
): Promise<T> {
  signal.throwIfAborted();
  if (typeof Worker === "undefined") {
    return parseDirect<T>(format, input, options);
  }
  const timeoutMs = options.timeoutMs ?? 120_000;

  return new Promise<T>((resolve, reject) => {
    const worker = new Worker(new URL("./mesh.worker.ts", import.meta.url), { type: "module" });
    let settled = false;

    const cleanup = () => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    };

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const succeed = (result: T) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const abort = () => fail(new DOMException("Aborted", "AbortError"));
    const timeout = setTimeout(() => fail(new RangeError("Mesh parser time budget")), timeoutMs);
    signal.addEventListener("abort", abort, { once: true });

    worker.onmessage = ({ data }) => {
      if (settled) return;
      if (data.type === "need-buffer") {
        if (!options.resolveBuffer) {
          worker.postMessage({ type: "buffer", id: data.id, error: "External buffers unsupported" });
          return;
        }
        options.resolveBuffer(data.uri).then(
          (bytes) => {
            if (settled) return;
            worker.postMessage({ type: "buffer", id: data.id, bytes }, [bytes]);
          },
          (error) => {
            fail(error);
          },
        );
        return;
      }
      if (data.type === "error") {
        if (data.code === "resource-limit") {
          fail(new RangeError("Mesh parser budget"));
        } else if (data.code === "runtime-unavailable") {
          fail(new ViewerError("runtime-unavailable", data.message || "Mesh parser runtime error"));
        } else {
          fail(new Error(data.message || "Invalid mesh"));
        }
        return;
      }
      if (data.type === "done") {
        succeed(data.result as T);
      }
    };

    worker.onerror = (event) => fail(new ViewerError("runtime-unavailable", event?.message || "Mesh parser failed"));

    try {
      if (input instanceof ArrayBuffer) {
        worker.postMessage({ type: "parse", format, bytes: input }, [input]);
      } else {
        worker.postMessage({ type: "parse", format, source: input });
      }
    } catch (error) {
      fail(error);
    }
  });
}

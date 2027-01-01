import { ViewerError } from "@anyfile/viewer-protocol";

import { createBookWorker } from "@anyfile/viewer-zip/book-worker";
import { SEVEN_ZIP_SIZE_LIMIT, type SevenZipListResult } from "./parsers/seven-zip";

export interface SevenZipSession {
  readonly listed: SevenZipListResult;
  readEntry(path: string, limit: number, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>>;
  dispose(): void;
}

export async function openSevenZipWorker(file: File, signal: AbortSignal): Promise<SevenZipSession> {
  signal.throwIfAborted();
  if (file.size > SEVEN_ZIP_SIZE_LIMIT) {
    throw new ViewerError("resource-limit", "7z 归档超过 128 MiB 浏览器安全上限。");
  }
  if (typeof Worker === "undefined" || typeof WebAssembly === "undefined") {
    throw new ViewerError("unsupported-environment", "当前浏览器不支持 7z WASM 解码器。");
  }
  const runtime = new URL("/vendor/comic-archive/3.8.9-anyfile.1/comic-archive.js", location.origin).href;
  const client = createBookWorker(new Worker(new URL("./seven-zip.worker.ts", import.meta.url), { type: "module" }), signal);
  try {
    const listed = await client.request<SevenZipListResult>({ type: "list", file, runtime });
    signal.throwIfAborted();
    return {
      listed,
      readEntry(path, limit, readSignal = signal) {
        return client.request<Uint8Array<ArrayBuffer>>({ type: "read", path, limit, runtime }, readSignal);
      },
      dispose() {
        client.dispose();
      },
    };
  } catch (error) {
    client.dispose();
    throw error;
  }
}

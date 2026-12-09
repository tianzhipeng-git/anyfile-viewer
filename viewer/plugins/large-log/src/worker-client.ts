import { isViewerAbortError } from "@anyfile/viewer-protocol";

import {
  createBlobChunkReader,
  runStreamingSearch,
  type SearchFilterOptions,
  type SearchProgressUpdate,
} from "./search-engine";
import type { SearchWorkerRequest, SearchWorkerResponse } from "./search.worker";

export interface SearchClientCallbacks {
  readonly onProgress: (update: SearchProgressUpdate) => void;
  readonly onError: (message: string) => void;
}

export class StreamingSearchClient {
  private worker: Worker | null = null;
  private workerBroken = false;
  private currentId = 0;
  private fallbackController: AbortController | null = null;
  private callbacks: SearchClientCallbacks | null = null;
  private disposed = false;

  private ensureWorker(): Worker | null {
    if (this.disposed || this.workerBroken || typeof Worker === "undefined") {
      return null;
    }
    if (this.worker) return this.worker;
    try {
      const worker = new Worker(new URL("./search.worker.ts", import.meta.url), {
        type: "module",
      });
      worker.onmessage = (event: MessageEvent<SearchWorkerResponse>) => {
        if (this.disposed) return;
        const msg = event.data;
        if (msg.id !== this.currentId) return;
        if (msg.type === "progress") {
          this.callbacks?.onProgress(msg.update);
        } else {
          this.callbacks?.onError(msg.message);
        }
      };
      worker.onerror = () => {
        this.workerBroken = true;
        this.worker?.terminate();
        this.worker = null;
      };
      this.worker = worker;
      return worker;
    } catch {
      this.workerBroken = true;
      return null;
    }
  }

  start(file: Blob, options: SearchFilterOptions, callbacks: SearchClientCallbacks): void {
    if (this.disposed) return;
    this.cancel();
    this.currentId += 1;
    const requestId = this.currentId;
    this.callbacks = callbacks;

    const worker = this.ensureWorker();
    if (worker) {
      worker.postMessage({
        type: "search",
        id: requestId,
        file,
        options,
      } satisfies SearchWorkerRequest);
      return;
    }

    // Fallback for environments without Web Workers (e.g. happy-dom tests).
    const controller = new AbortController();
    this.fallbackController = controller;
    const reader = createBlobChunkReader(file);
    void runStreamingSearch(reader, options, controller.signal, (update) => {
      if (this.disposed || controller.signal.aborted || this.currentId !== requestId) return;
      callbacks.onProgress(update);
    }).catch((error: unknown) => {
      if (this.disposed || isViewerAbortError(error) || controller.signal.aborted || this.currentId !== requestId) {
        return;
      }
      callbacks.onError(error instanceof Error ? error.message : String(error));
    });
  }

  cancel(): void {
    if (this.worker && this.currentId > 0) {
      this.worker.postMessage({ type: "cancel", id: this.currentId } satisfies SearchWorkerRequest);
    }
    this.fallbackController?.abort();
    this.fallbackController = null;
    this.currentId += 1;
    this.callbacks = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
  }
}

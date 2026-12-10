import { ViewerError, abortError } from "@anyfile/viewer-protocol";
import type { PublisherCopy } from "./messages";
import { RUNTIME_BASE, type WorkerRequest, type WorkerResponse } from "./types";

const WORKER_TIMEOUT_MS = 30_000;

export interface PublisherClient {
  initialize(): Promise<void>;
  open(file: Blob): Promise<{ readonly pages: number; readonly metadata: Record<string, string> }>;
  page(index: number): Promise<string>;
  dispose(): void;
}

export class PublisherWorkerClient implements PublisherClient {
  private readonly worker = new Worker(new URL("./kernel.worker.ts", import.meta.url), { type: "module" });
  private disposed = false;
  private cancel?: () => void;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly signal: AbortSignal,
    private readonly copy: PublisherCopy,
  ) {
    signal.addEventListener("abort", this.dispose, { once: true });
  }

  initialize(): Promise<void> {
    return this.enqueue({ type: "init", baseUrl: new URL(RUNTIME_BASE, location.origin).href }).then(() => undefined);
  }

  async open(file: Blob): Promise<{ readonly pages: number; readonly metadata: Record<string, string> }> {
    const response = await this.enqueue({ type: "open", file });
    if (response.type !== "opened") throw new ViewerError("open-failed", this.copy.invalid);
    return { pages: response.pages, metadata: response.metadata };
  }

  async page(index: number): Promise<string> {
    const response = await this.enqueue({ type: "page", index });
    if (response.type !== "page") throw new ViewerError("invalid-file", this.copy.invalid);
    return response.svg;
  }

  /** Serializes worker messages so concurrent page + thumbnail renders never collide on onmessage. */
  private enqueue(message: WorkerRequest): Promise<WorkerResponse> {
    const next = this.queue.then(() => this.request(message));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private request(message: WorkerRequest): Promise<WorkerResponse> {
    if (this.disposed || this.signal.aborted) return Promise.reject(abortError());
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.worker.onmessage = null;
        this.worker.onerror = null;
        this.cancel = undefined;
      };
      const fail = (error: unknown) => {
        cleanup();
        reject(error);
      };
      const timer = setTimeout(() => {
        fail(
          new ViewerError(
            message.type === "init" ? "unsupported-environment" : "resource-limit",
            message.type === "init" ? this.copy.unsupported : this.copy.limit,
          ),
        );
        this.dispose();
      }, WORKER_TIMEOUT_MS);
      this.cancel = () => fail(abortError());
      this.worker.onerror = () =>
        fail(
          new ViewerError(
            message.type === "init" ? "unsupported-environment" : "invalid-file",
            message.type === "init" ? this.copy.unsupported : this.copy.invalid,
          ),
        );
      this.worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
        cleanup();
        if (data.type === "error") {
          const text =
            data.code === "resource-limit"
              ? this.copy.limit
              : data.code === "unsupported-environment"
                ? this.copy.unsupported
                : this.copy.invalid;
          reject(new ViewerError(data.code, text));
        } else {
          resolve(data);
        }
      };
      try {
        this.worker.postMessage(message);
      } catch (error) {
        fail(error);
      }
    });
  }

  readonly dispose = () => {
    if (this.disposed) return;
    this.disposed = true;
    this.signal.removeEventListener("abort", this.dispose);
    this.cancel?.();
    this.worker.terminate();
  };
}

import { ViewerError } from "@anyfile/viewer-protocol";

/** Envelope a one-shot task worker must post back to the main thread. */
export type OneShotWorkerMessage =
  | { readonly result: unknown }
  | { readonly error: { readonly code: ConstructorParameters<typeof ViewerError>[0]; readonly message: string } };

export interface RunWorkerTaskOptions<TRequest> {
  /** Creates the dedicated worker. Called once per task; the task always terminates it. */
  readonly createWorker: () => Worker;
  /** Structured-cloned request posted to the worker. */
  readonly request: TRequest;
  /** Transferables moved to the worker alongside the request. */
  readonly transfer?: Transferable[];
  /** Aborting this signal terminates the worker and rejects with an AbortError. */
  readonly signal: AbortSignal;
  /** Maximum time the task may run. Omit for no timeout. */
  readonly timeoutMs?: number;
  /** Error used when the worker times out. Defaults to `resource-limit`. */
  readonly timeoutError?: { readonly code: ConstructorParameters<typeof ViewerError>[0]; readonly message: string };
  /** Error used when the worker emits an `error` event or `postMessage` throws. Defaults to `open-failed`. */
  readonly workerError?: { readonly code: ConstructorParameters<typeof ViewerError>[0]; readonly message: string };
}

const DEFAULT_TIMEOUT_ERROR = { code: "resource-limit" as const, message: "Worker task timed out." };
const DEFAULT_WORKER_ERROR = { code: "open-failed" as const, message: "Worker task failed." };

function abortError() {
  return new DOMException("Viewer operation aborted.", "AbortError");
}

/**
 * Runs a single request/response task on a fresh dedicated worker and always terminates it.
 * Resolves the worker's `{ result }` envelope, rejects its `{ error }` envelope as a `ViewerError`,
 * and turns abort, timeout, worker crashes and empty responses into `ViewerError`/`AbortError`.
 */
export function runWorkerTask<TRequest, TResult>(options: RunWorkerTaskOptions<TRequest>): Promise<TResult> {
  if (options.signal.aborted) return Promise.reject(abortError());
  return new Promise<TResult>((resolve, reject) => {
    const worker = options.createWorker();
    const timeoutError = options.timeoutError ?? DEFAULT_TIMEOUT_ERROR;
    const workerError = options.workerError ?? DEFAULT_WORKER_ERROR;
    let settled = false;
    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer);
      options.signal.removeEventListener("abort", onAbort);
      worker.terminate();
    };
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      action();
    };
    const onAbort = () => finish(() => reject(abortError()));

    const timer = options.timeoutMs === undefined
      ? undefined
      : setTimeout(() => finish(() => reject(new ViewerError(timeoutError.code, timeoutError.message))), options.timeoutMs);

    options.signal.addEventListener("abort", onAbort, { once: true });
    worker.onmessage = (event: MessageEvent<OneShotWorkerMessage>) => {
      const data = event.data;
      if ("error" in data) {
        finish(() => reject(new ViewerError(data.error.code, data.error.message)));
      } else if ("result" in data) {
        finish(() => resolve(data.result as TResult));
      } else {
        finish(() => reject(new ViewerError("invalid-file", "Empty worker response.")));
      }
    };
    worker.onerror = () => finish(() => reject(new ViewerError(workerError.code, workerError.message)));
    try {
      worker.postMessage(options.request, options.transfer ?? []);
    } catch (error) {
      finish(() => reject(new ViewerError(workerError.code, workerError.message, { cause: error })));
    }
  });
}

import { ViewerError, abortError, readBlob } from "@anyfile/viewer-protocol";

import type { LegacyWorkerRequest, LegacyWorkerResponse } from "./legacy-office.worker";
import type { LegacyOfficeModel } from "./model";
import { LegacyOfficeInvalidFile, parseLegacyOfficeBytes } from "./parse";

const WORKER_TIMEOUT_MS = 120_000;

type ClientMessages = {
  invalid: string;
  encrypted: string;
  tooLarge: string;
};

async function parseDirect(file: File, signal: AbortSignal, copy: ClientMessages): Promise<LegacyOfficeModel> {
  const bytes = await readBlob(file.slice(0, file.size), signal);
  if (signal.aborted) throw abortError();
  try {
    return parseLegacyOfficeBytes(bytes, file.name);
  } catch (error) {
    if (error instanceof LegacyOfficeInvalidFile) {
      throw new ViewerError("invalid-file", copy.invalid, { cause: error });
    }
    throw error;
  }
}

export async function parseLegacyOfficeInWorker(
  file: File,
  signal: AbortSignal,
  copy: ClientMessages,
): Promise<LegacyOfficeModel> {
  if (signal.aborted) throw abortError();
  if (typeof Worker === "undefined") {
    return parseDirect(file, signal, copy);
  }

  let worker: Worker;
  try {
    worker = new Worker(new URL("./legacy-office.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return parseDirect(file, signal, copy);
  }

  return new Promise<LegacyOfficeModel>((resolve, reject) => {
    let settled = false;
    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      worker.terminate();
      cb();
    };
    const onAbort = () => finish(() => reject(abortError()));
    const timer = setTimeout(() => {
      finish(() => reject(new ViewerError("resource-limit", copy.tooLarge)));
    }, WORKER_TIMEOUT_MS);

    signal.addEventListener("abort", onAbort, { once: true });
    worker.onerror = () => finish(() => reject(new ViewerError("invalid-file", copy.invalid)));
    worker.onmessage = (event: MessageEvent<LegacyWorkerResponse>) => {
      const data = event.data;
      if (data.type === "done") {
        finish(() => resolve(data.model));
      } else {
        const error = data.code === "resource-limit"
          ? new ViewerError("resource-limit", copy.tooLarge)
          : new ViewerError("invalid-file", data.code === "encrypted" ? copy.encrypted : copy.invalid);
        finish(() => reject(error));
      }
    };

    try {
      worker.postMessage({ file, fileName: file.name } satisfies LegacyWorkerRequest);
    } catch (error) {
      finish(() => reject(error));
    }
  });
}

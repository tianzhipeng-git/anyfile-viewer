/// <reference lib="webworker" />

import { ViewerError } from "@anyfile/viewer-protocol";

import { decodeFitsImage } from "./image";
import type { FitsHdu } from "./model";

export interface FitsImageWorkerRequest {
  readonly file: File;
  readonly hdu: FitsHdu;
  readonly signal?: never;
}

const worker = self as unknown as DedicatedWorkerGlobalScope;

worker.addEventListener("message", (event: MessageEvent<FitsImageWorkerRequest>) => {
  void handleMessage(event.data);
});

async function handleMessage(request: FitsImageWorkerRequest): Promise<void> {
  try {
    const image = await decodeFitsImage(request.file, new AbortController().signal, request.hdu);
    worker.postMessage({ result: image }, [image.data.buffer]);
  } catch (error) {
    const known = error instanceof ViewerError;
    worker.postMessage({
      error: { code: known ? error.code : "invalid-file", message: known ? error.message : "FITS image decode failed." },
    });
  }
}

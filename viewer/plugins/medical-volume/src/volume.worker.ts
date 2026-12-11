import { ViewerError } from "@anyfile/viewer-protocol";

import { parseVolumeBytes } from "./parser";
import type { VolumeData } from "./types";

export interface VolumeWorkerRequest {
  readonly file: File;
}

export type VolumeWorkerResponse =
  | { readonly result: VolumeData }
  | { readonly error: { readonly code: ViewerError["code"]; readonly message: string } };

self.onmessage = async (event: MessageEvent<VolumeWorkerRequest>) => {
  const post = (self as unknown as DedicatedWorkerGlobalScope).postMessage.bind(self);
  try {
    const controller = new AbortController();
    const bytes = new Uint8Array(await event.data.file.arrayBuffer());
    const volume = await parseVolumeBytes(bytes, controller.signal);
    post({ result: volume } satisfies VolumeWorkerResponse, [volume.voxels.buffer]);
  } catch (error) {
    const response: VolumeWorkerResponse =
      error instanceof ViewerError
        ? { error: { code: error.code, message: error.message } }
        : { error: { code: "invalid-file", message: error instanceof Error ? error.message : "Failed to decode volume." } };
    post(response);
  }
};

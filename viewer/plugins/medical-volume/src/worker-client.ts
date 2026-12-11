import { runWorkerTask } from "@anyfile/runtime-assets";
import type { WorkspaceReader } from "@anyfile/viewer-protocol";

import { parseVolumeFile } from "./parser";
import { VOLUME_DECODE_TIMEOUT_MS, type VolumeData } from "./types";
import type { VolumeWorkerRequest } from "./volume.worker";

export interface ParseVolumeOptions {
  readonly relativePath?: string;
  readonly workspace?: WorkspaceReader;
}

/**
 * Decodes a volume file, offloading the CPU-heavy byte parsing to a dedicated worker.
 * Files that depend on a workspace companion (`.nhdr` external data) fall back to the
 * main-thread parser because workspace reads are a main-thread RPC unavailable in the worker.
 */
export function parseVolumeInWorker(
  file: File,
  signal: AbortSignal,
  options: ParseVolumeOptions = {},
): Promise<VolumeData> {
  if (options.workspace && options.relativePath) {
    return parseVolumeFile(file, signal, options);
  }
  return runWorkerTask<VolumeWorkerRequest, VolumeData>({
    createWorker: () => new Worker(new URL("./volume.worker.ts", import.meta.url), { type: "module" }),
    request: { file },
    signal,
    timeoutMs: VOLUME_DECODE_TIMEOUT_MS,
    timeoutError: { code: "resource-limit", message: "Volume decoding timed out." },
    workerError: { code: "invalid-file", message: "Volume worker failed." },
  });
}

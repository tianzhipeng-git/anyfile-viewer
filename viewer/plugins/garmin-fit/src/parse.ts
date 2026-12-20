import { abortError, readBlob, ViewerError } from "@anyfile/viewer-protocol";

import { decodeFit, FitDecodeError } from "./fit";
import { buildFitDocument } from "./model";
import type { FitDocument } from "./types";

/** Long recordings stay well below this; larger files are rejected before any byte is read. */
export const MAX_FIT_BYTES = 64 * 1024 * 1024;

export interface FitSource {
  readonly size: number;
  read(offset: number, length: number, signal: AbortSignal): Promise<Uint8Array>;
}

export function createFileSource(file: File): FitSource {
  return {
    size: file.size,
    read: (offset, length, signal) => readBlob(file.slice(offset, offset + length), signal),
  };
}

export async function readFitDocument(source: FitSource, signal: AbortSignal): Promise<FitDocument> {
  if (signal.aborted) throw abortError();
  if (source.size === 0) throw new ViewerError("invalid-file", "The file is empty.");
  if (source.size > MAX_FIT_BYTES) {
    throw new ViewerError("resource-limit", `FIT files larger than ${MAX_FIT_BYTES / (1024 * 1024)} MiB are not supported.`);
  }
  const bytes = await source.read(0, source.size, signal);
  if (signal.aborted) throw abortError();
  if (bytes.byteLength !== source.size) throw new ViewerError("invalid-file", "The file could not be read completely.");
  try {
    return buildFitDocument(decodeFit(bytes));
  } catch (error) {
    if (error instanceof FitDecodeError) {
      throw new ViewerError(error.failure === "limit" ? "resource-limit" : "invalid-file", error.message, { cause: error });
    }
    throw error;
  }
}

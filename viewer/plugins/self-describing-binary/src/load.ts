import { abortError, readBlob, type BinarySource } from "@anyfile/viewer-protocol";

import { decodeSelfDescribing, type DecodeResult } from "./detect";
import { DecodeError, DECODE_LIMITS } from "./values";

/** Bounded whole-file read; these documents are buffered in full (see the size cap). */
export async function loadFromBlob(blob: Blob, name: string, signal: AbortSignal): Promise<DecodeResult> {
  if (blob.size > DECODE_LIMITS.maxBytes) {
    throw new DecodeError("resource-limit", `The document exceeds the ${DECODE_LIMITS.maxBytes} byte limit.`);
  }
  const bytes = await readBlob(blob, signal);
  if (signal.aborted) throw abortError();
  return decodeSelfDescribing(bytes, blob.size, name);
}

/** Bounded whole-file read across an Agent `BinarySource`. */
export async function loadFromSource(source: BinarySource, signal: AbortSignal): Promise<DecodeResult> {
  if (source.size > DECODE_LIMITS.maxBytes) {
    throw new DecodeError("resource-limit", `The document exceeds the ${DECODE_LIMITS.maxBytes} byte limit.`);
  }
  if (signal.aborted) throw abortError();
  const bytes = await source.read(0, source.size, signal);
  if (signal.aborted) throw abortError();
  return decodeSelfDescribing(bytes, source.size, source.name);
}

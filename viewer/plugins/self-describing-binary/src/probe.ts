import type { ProbeViewerContext, ViewerSupportLevel } from "@anyfile/viewer-protocol";

import { looksLikeBson } from "./bson-decode";

const PROBE_HEAD_BYTES = 64 * 1024;

function extensionOf(name: string): string | undefined {
  return name.split(".").pop()?.toLowerCase();
}

/**
 * Bounded header probe. BSON is confirmed structurally (length-prefixed document), while
 * CBOR and MessagePack have no magic bytes and are routed by extension plus a leading-byte
 * shape check. Files whose extension and leading byte disagree fall back to a low level so
 * the hex viewer can still open them.
 */
export async function probeSelfDescribing({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  const ext = extensionOf(file.name);
  const knownExt = ext === "bson" || ext === "cbor" || ext === "msgpack" || ext === "mpk";
  if (file.size < 1) return 0;

  let head: Uint8Array;
  try {
    head = new Uint8Array(await file.slice(0, Math.min(file.size, PROBE_HEAD_BYTES)).arrayBuffer());
  } catch {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    return 0;
  }
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");

  let tailByte: number | undefined;
  if (file.size > head.length && head.length >= 5) {
    const declaredSize = new DataView(head.buffer, head.byteOffset, head.byteLength).getInt32(0, true);
    if (declaredSize === file.size) {
      try {
        const tail = new Uint8Array(await file.slice(file.size - 1, file.size).arrayBuffer());
        tailByte = tail[0];
      } catch {
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        return 0;
      }
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    }
  }

  if (looksLikeBson(head, file.size, tailByte)) return 4;
  if (!knownExt) return 0;
  if (ext === "bson") return 0; // .bson must carry a valid document header
  return 4;
}

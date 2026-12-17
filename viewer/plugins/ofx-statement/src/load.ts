import { readFileRange } from "@anyfile/dev-binary-core";
import { ViewerError, abortError } from "@anyfile/viewer-protocol";

import { MAX_OFX_BYTES, decodeOfxText, parseOfxDocument, type OfxDocument } from "./parser";

/** Reads and parses a bounded OFX 1.x SGML or OFX 2.x XML statement file. */
export async function readOfxStatement(file: File, signal: AbortSignal): Promise<OfxDocument> {
  if (signal.aborted) throw abortError();
  if (file.size > MAX_OFX_BYTES) {
    throw new ViewerError("resource-limit", "The statement exceeds the 128 MiB limit.");
  }
  const bytes = await readFileRange(file, signal, 0, file.size);
  if (signal.aborted) throw abortError();
  return parseOfxDocument(decodeOfxText(bytes));
}

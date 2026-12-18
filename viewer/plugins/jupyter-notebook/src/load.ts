import { readFileRange } from "@anyfile/dev-binary-core";
import { ViewerError, abortError } from "@anyfile/viewer-protocol";

import { MAX_NOTEBOOK_BYTES, parseNotebookText, type NotebookDocument } from "./parser";

/** Reads and parses a bounded UTF-8 Jupyter notebook file. */
export async function readNotebook(file: File, signal: AbortSignal): Promise<NotebookDocument> {
  if (signal.aborted) throw abortError();
  if (file.size > MAX_NOTEBOOK_BYTES) {
    throw new ViewerError("resource-limit", "The notebook exceeds the 128 MiB limit.");
  }
  const bytes = await readFileRange(file, signal, 0, file.size);
  if (signal.aborted) throw abortError();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ViewerError("invalid-file", "The notebook is not valid UTF-8 text.");
  }
  return parseNotebookText(text);
}

import { readBlob, type ProbeViewerContext, type ViewerSupportLevel } from "@anyfile/viewer-protocol";

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;

export function matchesOle2Header(bytes: Uint8Array): boolean {
  return bytes.length >= OLE2_MAGIC.length && OLE2_MAGIC.every((value, index) => bytes[index] === value);
}

export async function probePublisher({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  signal.throwIfAborted();
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (extension !== "pub") return 0;
  const bytes = new Uint8Array(await readBlob(file.slice(0, OLE2_MAGIC.length), signal));
  signal.throwIfAborted();
  // Require OLE2 compound-file header so plain-text SSH `.pub` public keys are not claimed.
  // Full Publisher stream validation (`Contents` + `Quill`/`Escher`) happens inside libmspub in open().
  return matchesOle2Header(bytes) ? 3 : 0;
}

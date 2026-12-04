import { readBookZipCatalog } from "@anyfile/archive-metadata-viewer/zip-catalog";
import type { ProbeViewerContext, ViewerSupportLevel } from "@anyfile/viewer-protocol";

/** Detects the container layout from ZIP entry names only (no payload reads). */
export function detectLayeredLayout(names: ReadonlySet<string>): "ora" | "kra" | undefined {
  const hasMerged = names.has("mergedimage.png");
  if (names.has("stack.xml") && (hasMerged || names.has("Thumbnails/thumbnail.png") || [...names].some((n) => n.startsWith("data/") && n.endsWith(".png")))) {
    return "ora";
  }
  if (names.has("maindoc.xml") && (hasMerged || names.has("preview.png"))) {
    return "kra";
  }
  return undefined;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

/** Reads only the ZIP central directory; layer/XML payloads are validated by `open()`. */
export async function probeOraKrita({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  const ext = extensionOf(file.name);
  if (ext !== ".ora" && ext !== ".kra") return 0;
  let names: ReadonlySet<string>;
  try {
    ({ names } = await readBookZipCatalog(file, signal));
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return 0;
  }
  const layout = detectLayeredLayout(names);
  if (!layout) return 0;
  // Full support with a ready-made flattened composite; otherwise the layer tree is still readable.
  return names.has("mergedimage.png") || names.has("Thumbnails/thumbnail.png") || names.has("preview.png") ? 3 : 2;
}

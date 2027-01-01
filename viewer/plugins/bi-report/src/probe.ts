import { abortError, readBlob, type ProbeViewerContext, type ViewerSupportLevel } from "@anyfile/viewer-protocol";
import { readBookZipCatalog } from "@anyfile/viewer-zip/catalog";

const TWB_PROBE_BYTES = 64 * 1024;
const ZIP_PROBE_DIRECTORY_BYTES = 512 * 1024;

const POWER_BI_MARKERS = new Set([
  "report/layout",
  "datamodelschema",
  "datamodel",
  "datamashup",
  "connections",
]);

function decodeXmlHeader(bytes: Uint8Array): string {
  if (bytes.byteLength >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder("utf-16le").decode(bytes.subarray(2));
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder("utf-16be").decode(bytes.subarray(2));
    }
    if (bytes[0] === 0x3c && bytes[1] === 0x00) {
      return new TextDecoder("utf-16le").decode(bytes);
    }
    if (bytes[0] === 0x00 && bytes[1] === 0x3c) {
      return new TextDecoder("utf-16be").decode(bytes);
    }
  }
  return new TextDecoder("utf-8").decode(bytes);
}

function isTableauWorkbookXmlHeader(bytes: Uint8Array): boolean {
  const header = decodeXmlHeader(bytes)
    .replace(/^\uFEFF/, "")
    .replace(/^\s*(?:<\?xml[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*/, "");
  return /^<workbook(?:\s|>)/i.test(header);
}

export async function probeBiReport({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".twb")) {
    if (file.size === 0) return 0;
    const head = await readBlob(file.slice(0, Math.min(file.size, TWB_PROBE_BYTES)), signal);
    return isTableauWorkbookXmlHeader(head) ? 3 : 0;
  }

  const isPowerBi = lower.endsWith(".pbix") || lower.endsWith(".pbit");
  const isTwbx = lower.endsWith(".twbx");
  if (!isPowerBi && !isTwbx) return 0;
  if (file.size < 22) return 0;

  try {
    const { names } = await readBookZipCatalog(file, signal, {
      maxDirectoryBytes: ZIP_PROBE_DIRECTORY_BYTES,
    });
    if (isPowerBi) {
      for (const name of names) {
        if (POWER_BI_MARKERS.has(name.toLowerCase())) return 3;
      }
      return 0;
    }
    for (const name of names) {
      if (name.toLowerCase().endsWith(".twb")) return 3;
    }
    return 0;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return 0;
  }
}

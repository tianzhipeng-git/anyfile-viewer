import type { ProbeViewerContext, ViewerSupportLevel } from "@anyfile/viewer-protocol";
import { abortError } from "@anyfile/viewer-protocol";

import { excelManifest } from "./manifest";

const XML_PROBE_BYTES = 4096;

function looksLikeSpreadsheetMl(sample: string): boolean {
  return (
    sample.includes("schemas-microsoft-com:office:spreadsheet")
    || /progid=["']Excel\.Sheet["']/i.test(sample)
  );
}

export async function probeExcelWorkbook({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  const name = file.name.toLowerCase();
  const matched = excelManifest.formats.some(({ extensions }) =>
    extensions.some((extension) => name.endsWith(extension)),
  );
  if (!matched) return 0;

  if (name.endsWith(".xml")) {
    if (file.size === 0) return 0;
    const head = new Uint8Array(await file.slice(0, XML_PROBE_BYTES).arrayBuffer());
    if (signal.aborted) throw abortError();
    const text = new TextDecoder("utf-8").decode(head);
    return looksLikeSpreadsheetMl(text) ? 3 : 0;
  }

  // Cell values expose the main content, without workbook styling or chart semantics.
  return 3;
}

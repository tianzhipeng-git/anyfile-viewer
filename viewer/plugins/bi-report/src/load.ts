import { ViewerError, abortError } from "@anyfile/viewer-protocol";
import {
  isZipFileEntry,
  openZipReader,
  readZipEntryBytes,
  type ZipFileEntry,
} from "@anyfile/viewer-zip/bounded";

import { parsePowerBiArchive } from "./powerbi";
import { parseTableauPackagedWorkbook, parseTableauWorkbook } from "./tableau";
import {
  EncryptedBiArchiveError,
  MAX_BI_OPEN_ENTRY_BYTES,
  MAX_BI_ZIP_BYTES,
  type BiReportDocument,
} from "./types";

export async function readBiReport(
  file: Blob,
  fileName: string,
  signal: AbortSignal,
): Promise<BiReportDocument> {
  if (signal.aborted) throw abortError();
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pbix")) {
    return parsePowerBiArchive(file, fileName, "pbix", signal);
  }
  if (lower.endsWith(".pbit")) {
    return parsePowerBiArchive(file, fileName, "pbit", signal);
  }
  if (lower.endsWith(".twbx")) {
    return parseTableauPackagedWorkbook(file, fileName, signal);
  }
  if (lower.endsWith(".twb")) {
    return parseTableauWorkbook(file, fileName, signal);
  }
  throw new ViewerError("invalid-file", "Unsupported BI report file extension.");
}

export async function openBiPackageEntry(
  file: Blob,
  fileName: string,
  entryPath: string,
  maxBytes: number,
  signal: AbortSignal,
): Promise<{ readonly bytes: Uint8Array<ArrayBuffer>; readonly path: string }> {
  if (signal.aborted) throw abortError();
  const lower = fileName.toLowerCase();
  if (!lower.endsWith(".pbix") && !lower.endsWith(".pbit") && !lower.endsWith(".twbx")) {
    throw new ViewerError("invalid-file", "Standalone .twb files do not contain package entries.");
  }
  if (file.size > MAX_BI_ZIP_BYTES) {
    throw new ViewerError("resource-limit", "The BI package exceeds the 2 GiB limit.");
  }

  const normalized = entryPath.replace(/^entry:/i, "").replace(/^\/+/, "");
  if (!normalized || normalized.includes("..") || normalized.includes("\\")) {
    throw new ViewerError("invalid-file", "Invalid package entry path.");
  }

  let reader;
  try {
    reader = await openZipReader(file, signal, { checkEocd: true });
    const entries = await reader.getEntries();
    const fileEntries = entries.filter(isZipFileEntry);
    const exact = fileEntries.find((e) => e.filename === normalized);
    const caseInsensitive =
      exact ?? fileEntries.find((e) => e.filename.toLowerCase() === normalized.toLowerCase());
    let match: ZipFileEntry | undefined = caseInsensitive;
    if (!match) {
      const byBasename = fileEntries.filter(
        (e) => e.filename.split("/").pop()?.toLowerCase() === normalized.toLowerCase(),
      );
      if (byBasename.length === 1) match = byBasename[0];
    }
    if (!match) {
      throw new ViewerError("invalid-file", `Package entry not found: ${normalized}`);
    }
    if (match.encrypted) {
      throw new EncryptedBiArchiveError("The package entry is encrypted.");
    }
    const limit = Math.min(maxBytes, MAX_BI_OPEN_ENTRY_BYTES);
    const bytes = await readZipEntryBytes(match, limit, signal);
    return { bytes, path: match.filename };
  } finally {
    await reader?.close().catch(() => {});
  }
}

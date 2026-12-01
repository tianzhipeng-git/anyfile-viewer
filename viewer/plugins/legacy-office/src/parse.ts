import { parseCfbf } from "./cfbf";
import { parseDoc } from "./doc";
import type { LegacyOfficeModel } from "./model";
import { parsePpt } from "./ppt";
import { isCfbfHeader, isRtfHeader } from "./probe";
import { parseRtf } from "./rtf";

/** Raised when a byte buffer is not a legacy Word/PowerPoint/RTF document. */
export class LegacyOfficeInvalidFile extends Error {
  constructor(message = "The file is not a valid DOC, PPT, or RTF document.") {
    super(message);
    this.name = "LegacyOfficeInvalidFile";
  }
}

/**
 * Dispatch raw bytes to the DOC / PPT / RTF parser based on the magic header and file name.
 * Throws {@link LegacyOfficeInvalidFile} when nothing matches; parser-specific errors
 * (`DocParseError`, `PptParseError`, `RtfParseError`, `CfbfError`) propagate unchanged.
 */
export function parseLegacyOfficeBytes(bytes: Uint8Array, fileName: string): LegacyOfficeModel {
  const lower = fileName.toLowerCase();

  if (isRtfHeader(bytes)) {
    if (lower.endsWith(".ppt")) throw new LegacyOfficeInvalidFile();
    return parseRtf(bytes);
  }

  if (!isCfbfHeader(bytes)) throw new LegacyOfficeInvalidFile();

  const archive = parseCfbf(bytes);
  if (lower.endsWith(".ppt")) return parsePpt(archive);
  if (lower.endsWith(".doc")) return parseDoc(archive);
  if (archive.hasStream("WordDocument")) return parseDoc(archive);
  if (archive.hasStream("PowerPoint Document")) return parsePpt(archive);
  throw new LegacyOfficeInvalidFile();
}

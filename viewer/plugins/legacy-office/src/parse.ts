import { bytesToCfbfSource, parseCfbf, type CfbfByteSource } from "./cfbf";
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

function readAllSync(source: CfbfByteSource): Uint8Array {
  const out = new Uint8Array(source.size);
  let filled = 0;
  while (filled < out.byteLength) {
    const n = source.readSync(filled, out.subarray(filled));
    if (n <= 0) break;
    filled += n;
  }
  return filled === out.byteLength ? out : out.subarray(0, filled);
}

/**
 * Dispatch a synchronous range-readable source to DOC / PPT / RTF.
 * CFBF containers (`.doc` / `.ppt`) are parsed via sector-level range reads without loading the whole file.
 */
export function parseLegacyOfficeSource(source: CfbfByteSource, fileName: string): LegacyOfficeModel {
  const lower = fileName.toLowerCase();
  const header = new Uint8Array(Math.min(source.size, 512));
  const headerLen = header.byteLength > 0 ? source.readSync(0, header) : 0;
  const prefix = header.subarray(0, headerLen);

  if (isRtfHeader(prefix)) {
    if (lower.endsWith(".ppt")) throw new LegacyOfficeInvalidFile();
    return parseRtf(readAllSync(source));
  }

  if (!isCfbfHeader(prefix)) throw new LegacyOfficeInvalidFile();

  const archive = parseCfbf(source);
  if (lower.endsWith(".ppt")) return parsePpt(archive);
  if (lower.endsWith(".doc")) return parseDoc(archive);
  if (archive.hasStream("WordDocument")) return parseDoc(archive);
  if (archive.hasStream("PowerPoint Document")) return parsePpt(archive);
  throw new LegacyOfficeInvalidFile();
}

/**
 * Dispatch raw bytes to the DOC / PPT / RTF parser based on the magic header and file name.
 * Throws {@link LegacyOfficeInvalidFile} when nothing matches; parser-specific errors
 * (`DocParseError`, `PptParseError`, `RtfParseError`, `CfbfError`) propagate unchanged.
 */
export function parseLegacyOfficeBytes(bytes: Uint8Array, fileName: string): LegacyOfficeModel {
  return parseLegacyOfficeSource(bytesToCfbfSource(bytes), fileName);
}

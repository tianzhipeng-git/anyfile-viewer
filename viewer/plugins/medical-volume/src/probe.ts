import {
  abortError,
  readBlob,
  type ProbeViewerContext,
  type ViewerSupportLevel,
} from "@anyfile/viewer-protocol";
import { gunzipPrefix, isGzipMagic } from "./decompress";

const NIFTI2_HEADER_BYTES = 540;
const NIFTI1_HEADER_BYTES = 348;
const NRRD_PROBE_BYTES = 4096;
const GZIP_PROBE_SLICE_BYTES = 64 * 1024;

export function detectNiftiHeader(bytes: Uint8Array): "nifti-1" | "nifti-2" | "nifti-detached" | null {
  if (bytes.length < NIFTI1_HEADER_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sizeLE = view.getInt32(0, true);
  const sizeBE = view.getInt32(0, false);

  // NIfTI-1: sizeof_hdr === 348, magic at offset 344 ("n+1\0" single file, "ni1\0" detached .img)
  if (sizeLE === NIFTI1_HEADER_BYTES || sizeBE === NIFTI1_HEADER_BYTES) {
    const m0 = bytes[344];
    const m1 = bytes[345];
    const m2 = bytes[346];
    const m3 = bytes[347];
    if (m0 === 0x6e && m1 === 0x2b && m2 === 0x31 && m3 === 0x00) return "nifti-1";
    if (m0 === 0x6e && m1 === 0x69 && m2 === 0x31 && m3 === 0x00) return "nifti-detached";
  }

  // NIfTI-2: sizeof_hdr === 540, magic at offset 4 ("n+2\0\r\n\x1a\n" or "ni2\0\r\n\x1a\n")
  if (bytes.length >= NIFTI2_HEADER_BYTES && (sizeLE === NIFTI2_HEADER_BYTES || sizeBE === NIFTI2_HEADER_BYTES)) {
    const m0 = bytes[4];
    const m1 = bytes[5];
    const m2 = bytes[6];
    const m3 = bytes[7];
    if (m0 === 0x6e && m1 === 0x2b && m2 === 0x32 && m3 === 0x00) return "nifti-2";
    if (m0 === 0x6e && m1 === 0x69 && m2 === 0x32 && m3 === 0x00) return "nifti-detached";
  }

  return null;
}

export function detectNrrdHeader(bytes: Uint8Array): "inline" | "detached" | "unsupported-encoding" | null {
  if (bytes.length < 10) return null;
  // Magic: "NRRD0001" .. "NRRD0005" followed by newline
  if (
    bytes[0] !== 0x4e || bytes[1] !== 0x52 || bytes[2] !== 0x52 || bytes[3] !== 0x44 ||
    bytes[4] !== 0x30 || bytes[5] !== 0x30 || bytes[6] !== 0x30 ||
    bytes[7] < 0x31 || bytes[7] > 0x35
  ) {
    return null;
  }
  if (bytes[8] !== 0x0a && bytes[8] !== 0x0d) return null;

  const text = new TextDecoder("latin1").decode(bytes);
  const lines = text.split(/\r?\n/);
  let hasType = false;
  let hasDimension = false;
  let hasSizes = false;
  let encoding = "";
  let hasDataFile = false;

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === "") break;
    if (line.startsWith("#")) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    if (line[colonIdx + 1] === "=") continue; // key:=value pair
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim().toLowerCase();
    if (key === "type") hasType = val.length > 0;
    else if (key === "dimension") hasDimension = val.length > 0;
    else if (key === "sizes") hasSizes = val.length > 0;
    else if (key === "encoding") encoding = val;
    else if (key === "data file" || key === "datafile") hasDataFile = val.length > 0;
  }

  if (!hasType || !hasDimension || !hasSizes) return null;

  const supportedEncoding =
    encoding === "" ||
    encoding === "raw" ||
    encoding === "gzip" ||
    encoding === "gz" ||
    encoding === "ascii" ||
    encoding === "txt" ||
    encoding === "text";

  if (!supportedEncoding) return "unsupported-encoding";
  return hasDataFile ? "detached" : "inline";
}

export async function probeMedicalVolume({
  file,
  signal,
}: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  if (file.size < 10) return 0;

  const head = await readBlob(file.slice(0, Math.min(file.size, NRRD_PROBE_BYTES)), signal);
  if (signal.aborted) throw abortError();

  // Check uncompressed NIfTI-1 / NIfTI-2
  const nifti = detectNiftiHeader(head);
  if (nifti === "nifti-1" || nifti === "nifti-2") return 4;
  if (nifti === "nifti-detached") return 2;

  // Check NRRD / NHDR
  const nrrd = detectNrrdHeader(head);
  if (nrrd === "inline") return 4;
  if (nrrd === "detached") return 3;
  if (nrrd === "unsupported-encoding") return 1;

  // Check gzipped NIfTI (.nii.gz or magic-detected gzipped NIfTI)
  if (isGzipMagic(head)) {
    const gzSlice = file.slice(0, Math.min(file.size, GZIP_PROBE_SLICE_BYTES));
    const inflated = await gunzipPrefix(gzSlice, NIFTI2_HEADER_BYTES, signal);
    if (signal.aborted) throw abortError();
    if (inflated) {
      const gzNifti = detectNiftiHeader(inflated);
      if (gzNifti === "nifti-1" || gzNifti === "nifti-2") return 4;
      if (gzNifti === "nifti-detached") return 2;
    }
  }

  return 0;
}

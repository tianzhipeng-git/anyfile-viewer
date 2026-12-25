import { abortError } from "@anyfile/viewer-protocol";
import { decodeBinaryDxfToAscii, isBinaryDxfBytes } from "./binary-dxf";

export const CAD_INPUT_LIMIT = 128 * 1024 * 1024;
export const CAD_PROBE_BYTES = 64 * 1024;

export function decodeDxfText(bytes: Uint8Array): string {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    return decoder.decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export function decodeDxfBytes(bytes: Uint8Array): string {
  if (isBinaryDxfBytes(bytes)) {
    return decodeBinaryDxfToAscii(bytes);
  }
  if (bytes.includes(0)) {
    throw new Error("DXF file contains unexpected binary data.");
  }
  return decodeDxfText(bytes).replace(/^\uFEFF/, "");
}

export async function readDxfBytes(file: File, signal: AbortSignal): Promise<ArrayBuffer> {
  if (signal.aborted) throw abortError();
  if (file.size > CAD_INPUT_LIMIT) {
    throw new RangeError("DXF input exceeds the resource limit.");
  }
  const buffer = await file.arrayBuffer();
  if (signal.aborted) throw abortError();
  return buffer;
}

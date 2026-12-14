import { decodeBson, looksLikeBson } from "./bson-decode";
import { decodeCbor } from "./cbor-decode";
import { decodeMsgpack } from "./msgpack-decode";
import { DecodeError, type DataFormat, type DataValue } from "./values";

/** Sniffs the container format from the leading bytes, then the file extension. */
export function detectFormat(bytes: Uint8Array, fileSize: number, fileName: string): DataFormat | undefined {
  if (looksLikeBson(bytes, fileSize)) return "bson";

  const ext = fileName.split(".").pop()?.toLowerCase();
  const first = bytes[0];

  // A CBOR map/array is the common top-level container for structured data.
  const cborTopLevel = first !== undefined && ((first >= 0xa0 && first <= 0xbb) || (first >= 0x80 && first <= 0x9b) || first === 0xbf || first === 0x9f);

  // MessagePack top-level map/array tokens.
  const msgpackTopLevel = first !== undefined && ((first >= 0x80 && first <= 0x8f) || first === 0xde || first === 0xdf || (first >= 0x90 && first <= 0x9f) || first === 0xdc || first === 0xdd);

  if (ext === "cbor") return "cbor";
  if (ext === "msgpack" || ext === "mpk") return "msgpack";
  if (ext === "bson") return "bson";

  // Fall back to the leading-byte heuristic when there is no decisive extension.
  // The two ranges overlap for fixmap/fixarray, so prefer CBOR (byte-tolerant) only when CBOR-specific markers appear.
  if (cborTopLevel) return "cbor";
  if (msgpackTopLevel) return "msgpack";
  return undefined;
}

export type DecodeResult = { readonly format: DataFormat; readonly value: DataValue };

/** Decodes `bytes` using the detected format, throwing `DecodeError` on malformed input. */
export function decodeSelfDescribing(bytes: Uint8Array, fileSize: number, fileName: string): DecodeResult {
  const format = detectFormat(bytes, fileSize, fileName);
  if (!format) throw new DecodeError("invalid-file", "The file is not a recognised BSON, CBOR, or MessagePack document.");

  if (format === "bson" && !looksLikeBson(bytes, fileSize)) {
    throw new DecodeError("invalid-file", "The file is not a complete BSON document.");
  }

  switch (format) {
    case "bson":
      return { format, value: decodeBson(bytes) };
    case "cbor":
      return { format, value: decodeCbor(bytes) };
    case "msgpack":
      return { format, value: decodeMsgpack(bytes) };
  }
}

import type { ProbeViewerContext, ViewerSupportLevel } from "@anyfile/viewer-protocol";

import { Asn1Error, readNodeHeader, readOid } from "./asn1";

/** 16 KiB covers any ordinary certificate or CSR, including SCT and policy lists. */
const PROBE_BYTES = 16 * 1024;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const SIGNED_DATA_OID = "1.2.840.113549.1.7.2";
const ANY_SUPPORTED_LABEL = /-----BEGIN ((?:TRUSTED |X509 )?CERTIFICATE|(?:NEW )?CERTIFICATE REQUEST|PKCS7|PKCS #7 SIGNED DATA)-----/;

function latin1(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
}

/** Detects a DER certificate, CSR (PKCS#10) or PKCS#7 SignedData from its outer structure. */
function derSupport(head: Uint8Array, fileSize: number): ViewerSupportLevel {
  if (head[0] !== 0x30) return 0;
  try {
    const outer = readNodeHeader(head, 0, head.byteLength);
    if (outer.end !== fileSize) return 0;
    const first = readNodeHeader(head, outer.contentStart, head.byteLength);
    const second = readNodeHeader(head, first.end, head.byteLength);
    // PKCS#7 SignedData: SEQUENCE { OID signedData, [0] EXPLICIT ... }.
    if (first.tag === 0x06 && readOid(head, first) === SIGNED_DATA_OID && second.tag === 0xa0) return 4;
    // Certificate and CSR info both open with a SEQUENCE whose second field is a SEQUENCE.
    if (first.tag !== 0x30) return 0;
    return second.tag === 0x30 ? 4 : 0;
  } catch (error) {
    if (!(error instanceof Asn1Error)) throw error;
    return 0;
  }
}

export async function inspectCertificate({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (file.size < 64 || file.size > MAX_FILE_BYTES) return 0;
  let head: Uint8Array;
  try {
    head = new Uint8Array(await file.slice(0, Math.min(file.size, PROBE_BYTES)).arrayBuffer());
  } catch {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    return 0;
  }
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");

  const text = latin1(head);
  if (text.includes("-----BEGIN ")) {
    return ANY_SUPPORTED_LABEL.test(text) ? 4 : 0;
  }

  return derSupport(head, file.size);
}

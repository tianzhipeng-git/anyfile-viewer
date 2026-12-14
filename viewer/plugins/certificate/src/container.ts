import {
  Asn1Error,
  child,
  childNodes,
  createBudget,
  readNode,
  readOid,
  unsignedBytes,
  type DerNode,
} from "./asn1";
import {
  parseCertificate,
  parseExtensions,
  parseName,
  publicKeyInfo,
  readAlgorithm,
  readPemBlocks,
  signatureAlgorithmName,
  type CertificateReport,
  type DistinguishedName,
  type ExtensionReport,
  type PemBlock,
} from "./certificate";

const SIGNED_DATA_OID = "1.2.840.113549.1.7.2";
const EXTENSION_REQUEST_ATTRIBUTE = "1.2.840.113549.1.9.14";
const MAX_CERTIFICATES = 40;

export interface CsrReport {
  readonly version: number;
  readonly subject: DistinguishedName;
  readonly signatureAlgorithm: string;
  readonly publicKeyAlgorithm: string;
  readonly publicKeyBits?: number;
  readonly publicKeyCurve?: string;
  readonly requestedExtensions: readonly ExtensionReport[];
  readonly der: Uint8Array;
}

export type FileKind = "certificate" | "csr" | "pkcs7";

export interface DecodedFile {
  readonly kind: FileKind;
  readonly certificates: readonly CertificateReport[];
  /** Present only when `kind === "csr"`. */
  readonly csr?: CsrReport;
}

function readTopOid(bytes: Uint8Array, node: DerNode, index: number, budget = createBudget()): string | undefined {
  const field = child(bytes, node, index, budget);
  return field?.tag === 0x06 ? readOid(bytes, field) : undefined;
}

/** SignedData ::= SEQUENCE { contentType OID, [0] EXPLICIT SignedData }. */
function isPkcs7Der(bytes: Uint8Array): boolean {
  if (bytes[0] !== 0x30) return false;
  try {
    const root = readNode(bytes, 0, bytes.byteLength);
    return readTopOid(bytes, root, 0) === SIGNED_DATA_OID && child(bytes, root, 1)?.tag === 0xa0;
  } catch (error) {
    if (!(error instanceof Asn1Error)) throw error;
    return false;
  }
}

/** CertificationRequest ::= SEQUENCE { CertificationRequestInfo, sigAlg, sigBITSTRING }. */
function isCsrDer(bytes: Uint8Array): boolean {
  if (bytes[0] !== 0x30) return false;
  try {
    const root = readNode(bytes, 0, bytes.byteLength);
    const info = child(bytes, root, 0);
    const signatureAlgorithm = child(bytes, root, 1);
    return info?.tag === 0x30 && signatureAlgorithm?.tag === 0x30
      && child(bytes, info, 0)?.tag === 0x02 && child(bytes, info, 1)?.tag === 0x30;
  } catch (error) {
    if (!(error instanceof Asn1Error)) throw error;
    return false;
  }
}

/** Extracts every embedded certificate from a PKCS#7 SignedData structure. */
export function parsePkcs7(der: Uint8Array): CertificateReport[] {
  const budget = createBudget();
  const root = readNode(der, 0, der.byteLength, budget);
  const contentNode = child(der, root, 1, budget);
  const signedData = contentNode ? child(der, contentNode, 0, budget) : undefined;
  if (!signedData || signedData.tag !== 0x30) throw new Asn1Error("Not a PKCS#7 SignedData structure.");
  // SignedData: version, digestAlgorithms, contentInfo, [0] certificates, [1] crls, signerInfos.
  const certificatesNode = childNodes(der, signedData, budget).find((field) => field.tag === 0xa0);
  if (!certificatesNode) return [];
  const reports: CertificateReport[] = [];
  for (const entry of childNodes(der, certificatesNode, budget)) {
    if (entry.tag !== 0x30) continue;
    try {
      reports.push(parseCertificate(der.subarray(entry.start, entry.end)));
    } catch (error) {
      if (!(error instanceof Asn1Error)) throw error;
    }
    if (reports.length >= MAX_CERTIFICATES) break;
  }
  return reports;
}

/** Parses a PKCS#10 CertificationRequest into a read-only report. */
export function parseCsr(der: Uint8Array): CsrReport {
  const budget = createBudget();
  const root = readNode(der, 0, der.byteLength, budget);
  if (root.tag !== 0x30 || root.end !== der.byteLength) throw new Asn1Error("CSR is not a single DER SEQUENCE.");
  const info = child(der, root, 0, budget);
  const signatureNode = child(der, root, 1, budget);
  if (!info || info.tag !== 0x30 || signatureNode?.tag !== 0x30) throw new Asn1Error("Not a PKCS#10 certification request.");

  const versionNode = child(der, info, 0, budget);
  const subjectNode = child(der, info, 1, budget);
  const spkiNode = child(der, info, 2, budget);
  if (versionNode?.tag !== 0x02 || subjectNode?.tag !== 0x30 || spkiNode?.tag !== 0x30) {
    throw new Asn1Error("CertificationRequestInfo is missing required fields.");
  }
  const publicKey = publicKeyInfo(der, spkiNode, budget);
  const signature = readAlgorithm(der, signatureNode, budget);

  let requestedExtensions: ExtensionReport[] = [];
  const attributesNode = child(der, info, 3, budget);
  if (attributesNode?.tag === 0xa0) {
    for (const attribute of childNodes(der, attributesNode, budget)) {
      if (readTopOid(der, attribute, 0, budget) !== EXTENSION_REQUEST_ATTRIBUTE) continue;
      const values = child(der, attribute, 1, budget);
      // values is SET OF { Extensions SEQUENCE }; parseExtensions reads it as a [3]-like wrapper.
      if (values) requestedExtensions = parseExtensions(der, values, budget);
      break;
    }
  }

  return {
    version: unsignedBytes(der, versionNode).reduce((value, byte) => value * 256 + byte, 0) + 1,
    subject: parseName(der, subjectNode, budget),
    signatureAlgorithm: signatureAlgorithmName(signature.oid),
    publicKeyAlgorithm: publicKey.algorithm,
    publicKeyBits: publicKey.bits,
    publicKeyCurve: publicKey.curve,
    requestedExtensions,
    der,
  };
}

/** Classifies a DER-encoded container as a certificate, CSR or PKCS#7 bundle. */
export function decodeDerFile(bytes: Uint8Array): DecodedFile {
  if (isPkcs7Der(bytes)) return { kind: "pkcs7", certificates: parsePkcs7(bytes) };
  if (isCsrDer(bytes)) return { kind: "csr", certificates: [], csr: parseCsr(bytes) };
  return { kind: "certificate", certificates: [parseCertificate(bytes)] };
}

const CSR_PEM_LABELS = new Set(["CERTIFICATE REQUEST", "NEW CERTIFICATE REQUEST"]);
const PKCS7_PEM_LABELS = new Set(["PKCS7", "PKCS #7 SIGNED DATA"]);

/** Classifies PEM blocks (certificates, a CSR, or a PKCS#7 bundle) into a decoded file. */
export function decodePemFile(blocks: readonly PemBlock[]): DecodedFile | undefined {
  const certificates = blocks
    .filter(({ label }) => label.endsWith("CERTIFICATE"))
    .flatMap(({ der }) => {
      try {
        return [parseCertificate(der)];
      } catch (error) {
        if (!(error instanceof Asn1Error)) throw error;
        return [];
      }
    });
  if (certificates.length) return { kind: "certificate", certificates };

  const csrBlock = blocks.find(({ label }) => CSR_PEM_LABELS.has(label));
  if (csrBlock) return { kind: "csr", certificates: [], csr: parseCsr(csrBlock.der) };

  const pkcs7Block = blocks.find(({ label }) => PKCS7_PEM_LABELS.has(label));
  if (pkcs7Block) {
    const certs = parsePkcs7(pkcs7Block.der);
    if (certs.length) return { kind: "pkcs7", certificates: certs };
  }
  return undefined;
}

/** Decodes a certificate, CSR or PKCS#7 file from DER or PEM bytes. */
export function decodeFile(bytes: Uint8Array): DecodedFile {
  if (bytes[0] === 0x30) return decodeDerFile(bytes);
  const decoded = decodePemFile(readPemBlocks(new TextDecoder("utf-8").decode(bytes)));
  if (!decoded) throw new Asn1Error("No X.509 certificate, CSR or PKCS#7 content found.");
  return decoded;
}

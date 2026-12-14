import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { Asn1Error } from "./asn1";
import { readPemBlocks, parseCertificate } from "./certificate";
import { decodeFile, decodePemFile, parseCsr, parsePkcs7 } from "./container";

const examples = join(process.cwd(), "examples");
const read = (name: string) => new Uint8Array(readFileSync(join(examples, name)));
const pem = (name: string) => new TextDecoder().decode(read(name));

function csrBlock(name: string) {
  const block = readPemBlocks(pem(name)).find(({ label }) => label === "CERTIFICATE REQUEST");
  if (!block) throw new Error(`No CSR in ${name}`);
  return block.der;
}

describe("CSR (PKCS#10) parsing", () => {
  it("reads a generated PEM CSR with requested extensions", () => {
    const csr = parseCsr(csrBlock("sample-csr.pem"));
    expect(csr.version).toBe(1);
    expect(csr.subject.display).toBe("C=US, O=Anyfile Examples, OU=Sample Requests, CN=csr.example.anyfile.invalid");
    expect(csr.signatureAlgorithm).toBe("SHA-256 with RSA");
    expect(csr.publicKeyAlgorithm).toBe("RSA");
    expect(csr.publicKeyBits).toBe(2048);
    const byOid = Object.fromEntries(csr.requestedExtensions.map((extension) => [extension.oid, extension]));
    expect(byOid["2.5.29.17"]?.items).toEqual([
      "DNS: csr.example.anyfile.invalid",
      "DNS: www.csr.example.anyfile.invalid",
    ]);
    expect(byOid["2.5.29.15"]?.items).toEqual(["digitalSignature", "keyEncipherment"]);
    expect(byOid["2.5.29.37"]?.items).toEqual(["TLS server authentication"]);
  });

  it("accepts a DER-encoded CSR through the container classifier", () => {
    const decoded = decodeFile(read("sample-csr.der"));
    expect(decoded.kind).toBe("csr");
    expect(decoded.certificates).toEqual([]);
    expect(decoded.csr?.subject.display).toContain("csr.example.anyfile.invalid");
  });

  it("rejects a certificate as a CSR", () => {
    expect(() => parseCsr(read("sample-leaf.der"))).toThrow(Asn1Error);
  });
});

describe("PKCS#7 parsing", () => {
  it("extracts the embedded certificates from a SignedData bundle", () => {
    const reports = parsePkcs7(read("sample-chain.p7b"));
    expect(reports).toHaveLength(2);
    expect(reports[0]!.subject.display).toBe("C=US, O=Anyfile Examples, OU=Sample Certificates, CN=www.example.anyfile.invalid");
    expect(reports[1]!.isCa).toBe(true);
  });

  it("classifies a DER bundle as pkcs7 and carries the same certificates", () => {
    const decoded = decodeFile(read("sample-chain.p7b"));
    expect(decoded.kind).toBe("pkcs7");
    expect(decoded.certificates.map(({ subject }) => subject.display)).toEqual(
      parsePkcs7(read("sample-chain.p7b")).map(({ subject }) => subject.display),
    );
  });
});

describe("PEM container classification", () => {
  it("routes certificate blocks, CSR blocks", () => {
    expect(decodePemFile(readPemBlocks(pem("sample-chain.pem")))?.kind).toBe("certificate");
    expect(decodePemFile(readPemBlocks(pem("sample-csr.pem")))?.kind).toBe("csr");
  });

  it("returns undefined for private-key-only PEM", () => {
    expect(decodePemFile(readPemBlocks(pem("disguised-private-key.pem")))).toBeUndefined();
  });
});

describe("DER certificate stays a certificate", () => {
  it("parses a lone DER certificate", () => {
    const decoded = decodeFile(read("sample-leaf.der"));
    expect(decoded.kind).toBe("certificate");
    expect(decoded.certificates[0]!.subject.display).toBe(parseCertificate(read("sample-leaf.der")).subject.display);
  });
});

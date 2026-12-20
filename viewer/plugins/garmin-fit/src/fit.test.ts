import { describe, expect, it } from "vitest";

import { FitDecodeError, decodeFit, fitCrc } from "./fit";

/** Builds a minimal FIT file around `records` bytes, wiring the header fields and trailing CRC. */
function fitFile(records: readonly number[], options: { protocol?: number; dataSize?: number; crc?: "valid" | "invalid" } = {}) {
  const header = new Uint8Array(14);
  header[0] = 14;
  header[1] = options.protocol ?? 0x10;
  header[2] = 0x2c;
  header[3] = 0x08;
  const dataSize = options.dataSize ?? records.length;
  new DataView(header.buffer).setUint32(4, dataSize, true);
  header.set(new TextEncoder().encode(".FIT"), 8);
  const body = Uint8Array.from(records);
  const crc = fitCrc(new Uint8Array([...header, ...body]), 0, header.length + body.length);
  const bytes = new Uint8Array(header.length + body.length + 2);
  bytes.set(header, 0);
  bytes.set(body, header.length);
  const stored = options.crc === "invalid" ? crc ^ 0xffff : crc;
  new DataView(bytes.buffer).setUint16(header.length + body.length, stored, true);
  return bytes;
}

/** Definition + one full data record (timestamp 1000, heart rate 120) for record messages. */
const RECORD_DEFINITION = [0x40, 0x00, 0x00, 0x14, 0x00, 0x02, 0xfd, 0x04, 0x06, 0x03, 0x01, 0x02];
const FIRST_RECORD = [0x00, 0xe8, 0x03, 0x00, 0x00, 120];

describe("FIT decoder", () => {
  it("decodes definition and data messages with the trailing integrity check", () => {
    const decoded = decodeFit(fitFile([...RECORD_DEFINITION, ...FIRST_RECORD]));
    expect(decoded.headerSize).toBe(14);
    expect(decoded.protocolMajor).toBe(1);
    expect(decoded.protocolMinor).toBe(0);
    expect(decoded.integrityVerified).toBe(true);
    expect(decoded.messages).toHaveLength(1);
    expect(decoded.messages[0].global).toBe(20);
    expect(decoded.messages[0].values.get(253)).toBe(1000);
    expect(decoded.messages[0].values.get(3)).toBe(120);
  });

  it("rolls compressed timestamp headers forward from the previous timestamp", () => {
    // 1000 - (1000 % 32) = 992, so offset 5 becomes 1029 and offset 7 becomes 1031.
    const decoded = decodeFit(fitFile([...RECORD_DEFINITION, ...FIRST_RECORD, 0x85, 121, 0x87, 122]));
    expect(decoded.messages.map((message) => message.values.get(253))).toEqual([1000, 1029, 1031]);
    expect(decoded.messages.map((message) => message.values.get(3))).toEqual([120, 121, 122]);
  });

  it("honours big-endian definitions", () => {
    const definition = [0x40, 0x00, 0x01, 0x14, 0x00, 0x01, 0xfd, 0x04, 0x06];
    const decoded = decodeFit(fitFile([...definition, 0x00, 0x00, 0x00, 0x10, 0x00]));
    expect(decoded.messages[0].values.get(253)).toBe(0x1000);
  });

  it("treats the invalid sentinel as a missing value", () => {
    const decoded = decodeFit(fitFile([...RECORD_DEFINITION, 0x00, 0xe8, 0x03, 0x00, 0x00, 0xff]));
    expect(decoded.messages[0].values.has(3)).toBe(false);
  });

  it("reports a mismatched CRC without failing the decode", () => {
    expect(decodeFit(fitFile([...RECORD_DEFINITION, ...FIRST_RECORD], { crc: "invalid" })).integrityVerified).toBe(false);
  });

  it("rejects invalid headers, magic and truncated sections", () => {
    expect(() => decodeFit(new Uint8Array(8))).toThrow(FitDecodeError);
    const badMagic = fitFile([...RECORD_DEFINITION, ...FIRST_RECORD]);
    badMagic.set(new TextEncoder().encode(".BAD"), 8);
    expect(() => decodeFit(badMagic)).toThrow("Missing .FIT signature.");
    const badSize = fitFile([...RECORD_DEFINITION, ...FIRST_RECORD], { dataSize: 9999 });
    expect(() => decodeFit(badSize)).toThrow("runs past the file end");
    expect(() => decodeFit(fitFile([...RECORD_DEFINITION, ...FIRST_RECORD]).slice(0, 18))).toThrow(FitDecodeError);
  });

  it("fails with the limit reason when the message budget is exhausted", () => {
    const bytes = fitFile([...RECORD_DEFINITION, ...FIRST_RECORD]);
    try {
      decodeFit(bytes, 0);
      throw new Error("expected a decode failure");
    } catch (error) {
      expect(error).toBeInstanceOf(FitDecodeError);
      expect((error as FitDecodeError).failure).toBe("limit");
    }
  });

  it("rejects data records whose local type has no definition", () => {
    expect(() => decodeFit(fitFile([...FIRST_RECORD]))).toThrow("no definition");
  });
});

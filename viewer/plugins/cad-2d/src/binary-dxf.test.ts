import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { decodeBinaryDxfToAscii, isBinaryDxfBytes, probeBinaryDxf } from "./binary-dxf";
import { decodeDxfBytes } from "./read";
import { parseCadScene } from "./scene";

const SAMPLE_BINARY_DXF = resolve(__dirname, "../examples/sample-binary.dxf");
const SENTINEL = new Uint8Array([
  ...new TextEncoder().encode("AutoCAD Binary DXF\r\n"),
  0x1a,
  0x00,
]);

type TagSpec =
  | { code: number; kind: "str"; value: string | Uint8Array }
  | { code: number; kind: "i16"; value: number }
  | { code: number; kind: "i32"; value: number }
  | { code: number; kind: "i64"; value: bigint }
  | { code: number; kind: "f64"; value: number }
  | { code: number; kind: "u8"; value: number }
  | { code: number; kind: "bin"; value: Uint8Array };

function encodeBinaryDxf(tags: readonly TagSpec[], codeWidth: 1 | 2, trailingBytes: number[] = []): Uint8Array {
  const parts: Uint8Array[] = [SENTINEL];
  const encoder = new TextEncoder();

  for (const tag of tags) {
    if (codeWidth === 1) {
      if (tag.code >= 0 && tag.code < 255) {
        parts.push(new Uint8Array([tag.code]));
      } else {
        const buf = new ArrayBuffer(3);
        const view = new DataView(buf);
        view.setUint8(0, 255);
        view.setInt16(1, tag.code, true);
        parts.push(new Uint8Array(buf));
      }
    } else {
      const buf = new ArrayBuffer(2);
      new DataView(buf).setInt16(0, tag.code, true);
      parts.push(new Uint8Array(buf));
    }

    if (tag.kind === "str") {
      const raw = typeof tag.value === "string" ? encoder.encode(tag.value) : tag.value;
      const out = new Uint8Array(raw.length + 1);
      out.set(raw);
      parts.push(out);
    } else if (tag.kind === "i16") {
      const buf = new ArrayBuffer(2);
      new DataView(buf).setInt16(0, tag.value, true);
      parts.push(new Uint8Array(buf));
    } else if (tag.kind === "i32") {
      const buf = new ArrayBuffer(4);
      new DataView(buf).setInt32(0, tag.value, true);
      parts.push(new Uint8Array(buf));
    } else if (tag.kind === "i64") {
      const buf = new ArrayBuffer(8);
      new DataView(buf).setBigInt64(0, tag.value, true);
      parts.push(new Uint8Array(buf));
    } else if (tag.kind === "f64") {
      const buf = new ArrayBuffer(8);
      new DataView(buf).setFloat64(0, tag.value, true);
      parts.push(new Uint8Array(buf));
    } else if (tag.kind === "u8") {
      parts.push(new Uint8Array([tag.value & 0xff]));
    } else if (tag.kind === "bin") {
      const out = new Uint8Array(1 + tag.value.length);
      out[0] = tag.value.length;
      out.set(tag.value, 1);
      parts.push(out);
    }
  }

  if (trailingBytes.length > 0) {
    parts.push(new Uint8Array(trailingBytes));
  }

  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    combined.set(part, offset);
    offset += part.length;
  }
  return combined;
}

describe("Binary DXF decoder", () => {
  it("probes and decodes the real R2013 binary DXF sample", () => {
    const bytes = new Uint8Array(readFileSync(SAMPLE_BINARY_DXF));
    expect(isBinaryDxfBytes(bytes)).toBe(true);
    expect(probeBinaryDxf(bytes)).toBe(true);

    const ascii = decodeDxfBytes(bytes);
    const scene = parseCadScene(ascii);
    expect(scene).toBeDefined();
    expect(scene!.units).toBe(4);
    expect(scene!.layers.WALLS).toBe(true);
    expect(scene!.layers.NOTES).toBe(true);
    expect(scene!.primitives.some((p) => p.kind === "text" && p.text === "Binary DXF Sample")).toBe(true);
    // 2 WALLS lines + 1 circle + 1 LWPOLYLINE + 2 lines expanded from MARKER block + 1 text = 7 primitives
    expect(scene!.primitives.length).toBe(7);
    expect(scene!.bounds.minX).toBeLessThanOrEqual(0);
    expect(scene!.bounds.maxX).toBeGreaterThanOrEqual(25);
  });

  it("supports R12 1-byte group codes including 0xFF extended data escapes", () => {
    const bytes = encodeBinaryDxf(
      [
        { code: 0, kind: "str", value: "SECTION" },
        { code: 2, kind: "str", value: "HEADER" },
        { code: 9, kind: "str", value: "$ACADVER" },
        { code: 1, kind: "str", value: "AC1009" },
        { code: 0, kind: "str", value: "ENDSEC" },
        { code: 0, kind: "str", value: "SECTION" },
        { code: 2, kind: "str", value: "ENTITIES" },
        { code: 0, kind: "str", value: "LINE" },
        { code: 8, kind: "str", value: "0" },
        { code: 62, kind: "i16", value: 1 },
        { code: 10, kind: "f64", value: 1.5 },
        { code: 20, kind: "f64", value: 2.5 },
        { code: 30, kind: "f64", value: 3.5 },
        { code: 11, kind: "f64", value: 11.5 },
        { code: 21, kind: "f64", value: 12.5 },
        { code: 31, kind: "f64", value: 13.5 },
        { code: 1001, kind: "str", value: "MYAPP" },
        { code: 1004, kind: "bin", value: new Uint8Array([0xde, 0xad, 0xbe, 0xef]) },
        { code: 1070, kind: "i16", value: 42 },
        { code: 1071, kind: "i32", value: 123456 },
        { code: 0, kind: "str", value: "ENDSEC" },
        { code: 0, kind: "str", value: "EOF" },
      ],
      1,
    );

    expect(probeBinaryDxf(bytes)).toBe(true);
    const ascii = decodeBinaryDxfToAscii(bytes);
    expect(ascii).toContain("1004\nDEADBEEF\n");
    const scene = parseCadScene(ascii);
    expect(scene).toBeDefined();
    expect(scene!.primitives).toHaveLength(1);
    const line = scene!.primitives[0];
    expect(line.kind).toBe("line");
    if (line.kind === "line") {
      expect(line.color).toBe("#ff0000");
      expect(line.points[0]).toEqual({ x: 1.5, y: 2.5, z: 3.5 });
      expect(line.points[1]).toEqual({ x: 11.5, y: 12.5, z: 13.5 });
    }
  });

  it("handles all binary value types, leading comments, codepages, non-canonical booleans, and trailing padding", () => {
    const latin1Label = new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x0a, 0x52, 0x6f, 0x6f, 0x6d]); // "Café\nRoom" in Windows-1252
    const bytes = encodeBinaryDxf(
      [
        { code: 999, kind: "str", value: "Generated by test" },
        { code: 0, kind: "str", value: "SECTION" },
        { code: 2, kind: "str", value: "HEADER" },
        { code: 9, kind: "str", value: "$DWGCODEPAGE" },
        { code: 3, kind: "str", value: "ANSI_1252" },
        { code: 0, kind: "str", value: "ENDSEC" },
        { code: 0, kind: "str", value: "SECTION" },
        { code: 2, kind: "str", value: "ENTITIES" },
        { code: 0, kind: "str", value: "TEXT" },
        { code: 8, kind: "str", value: "0" },
        { code: 10, kind: "f64", value: 5 },
        { code: 20, kind: "f64", value: 6 },
        { code: 40, kind: "f64", value: 2 },
        { code: 1, kind: "str", value: latin1Label },
        { code: 420, kind: "i32", value: 0x336699 },
        { code: 290, kind: "u8", value: 2 },
        { code: 160, kind: "i64", value: 4n },
        { code: 310, kind: "bin", value: new Uint8Array([0x01, 0x0a, 0xff]) },
        { code: 0, kind: "str", value: "ENDSEC" },
        { code: 0, kind: "str", value: "EOF" },
      ],
      2,
      [0x00, 0x00, 0x00, 0x00],
    );

    expect(probeBinaryDxf(bytes)).toBe(true);
    const ascii = decodeBinaryDxfToAscii(bytes);
    expect(ascii).toContain("310\n010AFF\n");
    expect(ascii).toContain("290\n1\n");
    expect(ascii).toContain("160\n4\n");
    const scene = parseCadScene(ascii);
    expect(scene).toBeDefined();
    expect(scene!.primitives).toHaveLength(1);
    const text = scene!.primitives[0];
    expect(text.kind).toBe("text");
    if (text.kind === "text") {
      expect(text.text).toBe("Café Room");
      expect(text.color).toBe("#336699");
    }
  });

  it("rejects truncated, invalid, and budget-exceeding binary DXF inputs", () => {
    expect(probeBinaryDxf(SENTINEL)).toBe(false);
    expect(() => decodeBinaryDxfToAscii(SENTINEL)).toThrow(/header/i);

    // Missing EOF
    const noEof = encodeBinaryDxf(
      [
        { code: 0, kind: "str", value: "SECTION" },
        { code: 2, kind: "str", value: "ENTITIES" },
        { code: 0, kind: "str", value: "ENDSEC" },
      ],
      2,
    );
    expect(() => decodeBinaryDxfToAscii(noEof)).toThrow(/incomplete/i);

    // Truncated mid-double
    const truncated = new Uint8Array([
      ...SENTINEL,
      0x00, 0x00, ...new TextEncoder().encode("SECTION\0"),
      0x02, 0x00, ...new TextEncoder().encode("ENTITIES\0"),
      0x0a, 0x00, 0x01, 0x02, 0x03, // code 10 (f64) with only 3 bytes
    ]);
    expect(() => decodeBinaryDxfToAscii(truncated)).toThrow(/unexpected end/i);

    // Budget enforcement throws RangeError
    const validBytes = new Uint8Array(readFileSync(SAMPLE_BINARY_DXF));
    expect(() => decodeBinaryDxfToAscii(validBytes, { maxGroups: 5 })).toThrow(RangeError);
    expect(() => decodeBinaryDxfToAscii(validBytes, { maxOutputChars: 32 })).toThrow(RangeError);
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { decodeBson, looksLikeBson } from "./bson-decode";
import { decodeCbor } from "./cbor-decode";
import { decodeMsgpack } from "./msgpack-decode";
import { detectFormat } from "./detect";
import { DecodeError, type DataValue } from "./values";

const examples = join(process.cwd(), "examples");
const bytes = (name: string) => new Uint8Array(readFileSync(join(examples, name)));

function asMap(value: DataValue): Map<string, DataValue> {
  expect(value.kind).toBe("map");
  const out = new Map<string, DataValue>();
  if (value.kind === "map") {
    for (const entry of value.entries) {
      if (entry.key.kind === "string") out.set(entry.key.value, entry.value);
    }
  }
  return out;
}

function scalar(value: DataValue | undefined): unknown {
  if (!value) return undefined;
  switch (value.kind) {
    case "string": return value.value;
    case "integer": return value.value;
    case "float": return value.value;
    case "boolean": return value.value;
    case "null": return null;
    default: return value.kind;
  }
}

describe("BSON / CBOR / MessagePack decoding", () => {
  it("decodes the shared BSON fixture", () => {
    const map = asMap(decodeBson(bytes("sample.bson")));
    expect(scalar(map.get("name"))).toBe("anyfile-demo");
    expect(scalar(map.get("version"))).toBe(3n);
    expect(scalar(map.get("active"))).toBe(true);
    expect(scalar(map.get("ratio"))).toBeCloseTo(0.75);
    expect(map.get("tags")?.kind).toBe("array");
    expect(map.get("nested")?.kind).toBe("map");
  });

  it("decodes the shared CBOR fixture", () => {
    const map = asMap(decodeCbor(bytes("sample.cbor")));
    expect(scalar(map.get("name"))).toBe("anyfile-demo");
    expect(scalar(map.get("version"))).toBe(3n);
    expect(scalar(map.get("active"))).toBe(true);
    expect(map.get("tags")?.kind).toBe("array");
    expect(map.get("nested")?.kind).toBe("map");
  });

  it("decodes the shared MessagePack fixture", () => {
    const map = asMap(decodeMsgpack(bytes("sample.msgpack")));
    expect(scalar(map.get("name"))).toBe("anyfile-demo");
    expect(scalar(map.get("version"))).toBe(3n);
    expect(scalar(map.get("active"))).toBe(true);
    expect(map.get("tags")?.kind).toBe("array");
    expect(map.get("nested")?.kind).toBe("map");
  });

  it("decodes CBOR indefinite-length and tags", () => {
    // {_ "a": 1, "b": [1,2]} indefinite map
    const cbor = new Uint8Array([0xbf, 0x61, 0x61, 0x01, 0x61, 0x62, 0x9f, 0x01, 0x02, 0xff, 0xff]);
    const map = asMap(decodeCbor(cbor));
    expect(scalar(map.get("a"))).toBe(1n);
    expect(map.get("b")?.kind).toBe("array");
  });

  it("decodes a CBOR epoch timestamp tag", () => {
    // tag(1) 1000
    const cbor = new Uint8Array([0xc1, 0x19, 0x03, 0xe8]);
    const value = decodeCbor(cbor);
    expect(value.kind).toBe("timestamp");
    if (value.kind === "timestamp") expect(value.value.toISOString()).toBe("1970-01-01T00:16:40.000Z");
  });

  it("decodes a MessagePack timestamp extension", () => {
    // fixext4 (0xd6) type -1, seconds 1000
    const mp = new Uint8Array([0xd6, 0xff, 0x00, 0x00, 0x03, 0xe8]);
    const value = decodeMsgpack(mp);
    expect(value.kind).toBe("timestamp");
    if (value.kind === "timestamp") expect(value.value.toISOString()).toBe("1970-01-01T00:16:40.000Z");
  });

  it("rejects truncated input", () => {
    expect(() => decodeBson(bytes("sample.bson").slice(0, 10))).toThrow(DecodeError);
    expect(() => decodeCbor(bytes("sample.cbor").slice(0, 4))).toThrow(DecodeError);
    expect(() => decodeMsgpack(bytes("sample.msgpack").slice(0, 4))).toThrow(DecodeError);
  });

  it("detects format from extension and structure", () => {
    const bsonBytes = bytes("sample.bson");
    expect(detectFormat(bsonBytes, bsonBytes.length, "x.bson")).toBe("bson");
    expect(detectFormat(bytes("sample.cbor"), 0, "x.cbor")).toBe("cbor");
    expect(detectFormat(bytes("sample.msgpack"), 0, "x.msgpack")).toBe("msgpack");
    expect(detectFormat(new Uint8Array([0x00, 0x01]), 2, "x.bin")).toBeUndefined();
  });

  it("validates BSON document framing", () => {
    const bsonBytes = bytes("sample.bson");
    expect(looksLikeBson(bsonBytes, bsonBytes.length)).toBe(true);
    expect(looksLikeBson(bsonBytes, bsonBytes.length + 10)).toBe(false);
  });
});

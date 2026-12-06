import { describe, expect, it } from "vitest";

import { ENCODING_OPTIONS, createDecoder, resolveEncodingLabel } from "./encodings";

const encoder = new TextEncoder();

describe("encodings", () => {
  it("exposes an auto-first option list covering common non-UTF-8 encodings", () => {
    expect(ENCODING_OPTIONS[0].value).toBe("");
    const values = ENCODING_OPTIONS.map((option) => option.value);
    expect(values).toEqual(expect.arrayContaining(["gbk", "gb18030", "big5", "shift_jis", "windows-1252"]));
  });

  it("sniffs UTF-16 and UTF-8 BOMs when selection is auto", () => {
    expect(resolveEncodingLabel("", new Uint8Array([0xff, 0xfe, 0x41]))).toBe("utf-16le");
    expect(resolveEncodingLabel("", new Uint8Array([0xfe, 0xff, 0x41]))).toBe("utf-16be");
    expect(resolveEncodingLabel("", new Uint8Array([0xef, 0xbb, 0xbf]))).toBe("utf-8");
    expect(resolveEncodingLabel("", encoder.encode("plain"))).toBe("utf-8");
    expect(resolveEncodingLabel("", undefined)).toBe("utf-8");
  });

  it("honors an explicit selection over BOM sniffing", () => {
    expect(resolveEncodingLabel("gbk", new Uint8Array([0xff, 0xfe]))).toBe("gbk");
  });

  it("creates decoders that decode GBK and Shift_JIS bytes correctly", () => {
    // "中文" in GBK: D6 D0 CE C4
    const gbk = createDecoder("gbk");
    expect(gbk?.decode(new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]))).toBe("中文");

    // "日本語" in Shift_JIS: 93 FA 96 7B 8C EA
    const sjis = createDecoder("shift_jis");
    expect(sjis?.decode(new Uint8Array([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea]))).toBe("日本語");
  });

  it("returns undefined for an unsupported encoding label so callers can fall back", () => {
    expect(createDecoder("definitely-not-an-encoding")).toBeUndefined();
  });
});

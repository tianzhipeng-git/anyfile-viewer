import { describe, expect, it } from "vitest";
import { detectFileMagic, sniffMagicFamily } from "./magic";

const ascii = (value: string) => new TextEncoder().encode(value);

describe("sniffMagicFamily", () => {
  it("classifies empty files and common binary containers", () => {
    expect(sniffMagicFamily(new Uint8Array())).toBe("empty");
    expect(sniffMagicFamily(ascii("%PDF-2.0\n"))).toBe("pdf");
    expect(sniffMagicFamily(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe("zip");
    expect(sniffMagicFamily(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toBe("ole2");
    expect(sniffMagicFamily(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]))).toBe("ebml");
    expect(sniffMagicFamily(ascii("AC1035\x00\x00"))).toBe("dwg");
    expect(sniffMagicFamily(ascii("RIFF\x00\x00\x00\x00WEBP"))).toBe("webp");
    expect(sniffMagicFamily(ascii("RIFF\x00\x00\x00\x00WAVE"))).toBe("riff");
  });

  it("distinguishes HEIC, AVIF, and generic ISOBMFF containers", () => {
    expect(sniffMagicFamily(ascii("\x00\x00\x00\x18ftypheic"))).toBe("heic");
    expect(sniffMagicFamily(ascii("\x00\x00\x00\x18ftypavif"))).toBe("avif");
    expect(sniffMagicFamily(ascii("\x00\x00\x00\x18ftypmp42"))).toBe("isobmff");
  });

  it("classifies text-based and unknown binary payloads without exposing content", () => {
    expect(sniffMagicFamily(ascii("  <!DOCTYPE html><html>"))).toBe("html");
    expect(sniffMagicFamily(ascii("{\\rtf1\\ansi"))).toBe("rtf");
    expect(sniffMagicFamily(ascii("<svg xmlns=\"http://www.w3.org/2000/svg\">"))).toBe("svg");
    expect(sniffMagicFamily(ascii("<?xml version=\"1.0\"?>"))).toBe("xml");
    expect(sniffMagicFamily(ascii("{\"secret\":\"private\"}"))).toBe("json");
    expect(sniffMagicFamily(ascii("plain private text"))).toBe("text");
    expect(sniffMagicFamily(new Uint8Array([0x00, 0x01, 0x02, 0xfe, 0xff]))).toBe("binary");
  });

  it("reads only the leading bytes from a File", async () => {
    expect(await detectFileMagic(new File([], "empty.psd"))).toBe("empty");
    expect(await detectFileMagic(new File(["<!doctype html>404"], "fake.pdf"))).toBe("html");
  });
});

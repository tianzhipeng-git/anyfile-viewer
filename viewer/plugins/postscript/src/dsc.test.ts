import { describe, expect, it } from "vitest";
import { buildDscInfo, extractShownStrings, isDosEps } from "./dsc";

const latin1 = new TextEncoder();

describe("buildDscInfo", () => {
  it("parses DSC comments, page count and bounding box", () => {
    const header = latin1.encode(
      [
        "%!PS-Adobe-3.0 EPSF-3.0",
        "%%Creator: test",
        "%%Title: Sample (test)",
        "%%Pages: 3",
        "%%BoundingBox: 10 20 110 220",
        "%%LanguageLevel: 2",
        "%%EndComments",
      ].join("\n"),
    );
    const info = buildDscInfo(header, new Uint8Array(0));
    expect(info.container).toBe("PostScript");
    expect(info.header).toBe("%!PS-Adobe-3.0 EPSF-3.0");
    expect(info.pageCount).toBe(3);
    expect(info.dsc.Title).toBe("Sample (test)");
    expect(info.boundingBox).toEqual([10, 20, 110, 220]);
    expect(info.width).toBe(100);
    expect(info.height).toBe(200);
  });

  it("counts %%Page markers when %%Pages is unavailable", () => {
    const header = latin1.encode("%!PS-Adobe-3.0\n%%Page: 1 1\n%%Page: 2 2\n");
    expect(buildDscInfo(header, new Uint8Array(0)).pageCount).toBe(2);
  });

  it("reads the DOS EPS binary header for container and box", () => {
    const bytes = new Uint8Array(32);
    bytes.set([0xc5, 0xd0, 0xd3, 0xc6], 0);
    const view = new DataView(bytes.buffer);
    view.setUint32(4, 32, true);
    view.setUint32(8, 1000, true);
    view.setInt16(20, 5, true);
    view.setInt16(22, 6, true);
    view.setInt16(24, 205, true);
    view.setInt16(26, 306, true);
    expect(isDosEps(bytes)).toBe(true);
    const info = buildDscInfo(bytes, new Uint8Array(0));
    expect(info.container).toBe("EPS");
    expect(info.width).toBe(200);
    expect(info.height).toBe(300);
  });
});

describe("extractShownStrings", () => {
  it("collects literal strings passed to show-family operators", () => {
    const src = [
      "(Hello) show",
      "(wor\\)ld) show",
      "(Second) ashow",
      "(no) pop",
      "(tab\\tend) show",
    ].join("\n");
    expect(extractShownStrings(src)).toEqual(["Hello", "wor)ld", "Second", "tab\tend"]);
  });

  it("ignores strings that are not followed by a show operator", () => {
    expect(extractShownStrings("(ignored) (also ignored)")).toEqual([]);
  });
});

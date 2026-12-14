import { describe, expect, it } from "vitest";
import { formatPageInches, parseSvgPage } from "./svg-page";
import { MAX_SVG_LENGTH } from "./types";

describe("Publisher SVG page parsing", () => {
  it("parses inch dimensions, drawing primitives and text blocks", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="8.5in" height="11in">
      <defs><rect width="10" height="10"/></defs>
      <g><rect width="100" height="50"/><text>Hello   World</text><text>   </text></g>
    </svg>`;
    const parsed = parseSvgPage(svg);
    expect(parsed).toEqual({
      widthPx: 816,
      heightPx: 1056,
      widthIn: 8.5,
      heightIn: 11,
      groups: 1,
      elements: 1,
      texts: ["Hello World"],
    });
    expect(formatPageInches(parsed)).toBe("8.5 × 11 in");
  });

  it("supports pt/mm units and viewBox fallback", () => {
    const pt = parseSvgPage('<svg xmlns="http://www.w3.org/2000/svg" width="72pt" height="144pt"/>');
    expect(pt.widthPx).toBeCloseTo(96, 3);
    expect(pt.heightPx).toBeCloseTo(192, 3);

    const vb = parseSvgPage('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 612 792"/>');
    expect(vb.widthPx).toBeCloseTo(816, 3);
    expect(vb.heightPx).toBeCloseTo(1056, 3);
  });

  it("rejects malformed, non-SVG and oversized SVGs", () => {
    expect(() => parseSvgPage("<html/>")).toThrow("invalid-file");
    expect(() => parseSvgPage('<svg xmlns="http://www.w3.org/2000/svg" width="0in" height="1in"/>')).toThrow(
      "invalid-file",
    );
    expect(() => parseSvgPage('<svg xmlns="http://www.w3.org/2000/svg" width="500in" height="1in"/>')).toThrow(
      "resource-limit",
    );
    expect(() =>
      parseSvgPage(`<svg xmlns="http://www.w3.org/2000/svg" width="1in" height="1in">${" ".repeat(MAX_SVG_LENGTH)}</svg>`),
    ).toThrow("resource-limit");
  });
});

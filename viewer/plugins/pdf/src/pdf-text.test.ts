// @vitest-environment node

import { describe, expect, it } from "vitest";
import type { PDFPageProxy } from "pdfjs-dist";

import { extractPageText } from "./pdf-text";

function fakePage(
  textContent: unknown,
  size = { width: 600, height: 800 },
): PDFPageProxy {
  return {
    getViewport: () => ({ width: size.width, height: size.height, transform: [1, 0, 0, -1, 0, size.height] }),
    getTextContent: async () => textContent,
  } as unknown as PDFPageProxy;
}

// identity-ish item transform placed near the top-left of a 600x800 page.
function item(str: string, x: number, y: number, width: number, fontSize = 10) {
  return {
    str,
    transform: [fontSize, 0, 0, fontSize, x, y],
    width,
    height: fontSize,
    dir: "ltr",
    fontName: "f1",
    hasEOL: false,
  };
}

describe("PDF text layer extraction", () => {
  it("returns null when a page has no meaningful text", async () => {
    const page = fakePage({ items: [{ type: "beginMarkedContent" }, item("   ", 0, 700, 0)] });
    expect(await extractPageText(page)).toBeNull();
  });

  it("maps text runs into page fractions with top-left origin", async () => {
    // Baseline y=760 near top of 800pt page; x=60 on 600pt page.
    const page = fakePage({ items: [item("Hello", 60, 760, 120, 10)] });
    const layer = await extractPageText(page);
    expect(layer).not.toBeNull();
    expect(layer!.scale).toBe(1);
    expect(layer!.words).toHaveLength(1);
    const [word] = layer!.words;
    expect(word.text).toBe("Hello");
    // x fraction ~ 60/600
    expect(word.x).toBeCloseTo(60 / 600, 3);
    // top = baselineY_css - fontSize; baseline css = 800 - 760 = 40 -> top = 30
    expect(word.y).toBeCloseTo((800 - 760 - 10) / 800, 3);
    expect(word.w).toBeCloseTo(120 / 600, 3);
    expect(word.h).toBeGreaterThan(10 / 800);
  });

  it("returns null when aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const page = fakePage({ items: [item("Hello", 0, 700, 50)] });
    expect(await extractPageText(page, controller.signal)).toBeNull();
  });
});

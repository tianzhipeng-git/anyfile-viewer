// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { AgentError, ViewerError } from "@anyfile/viewer-protocol";
import { captureExcelSheet, resolveExcelCaptureSheet } from "./capture";
import type { ExcelSession } from "./excel-client";
import type { SheetMetrics } from "./workbook";

const SHEETS: SheetMetrics[] = [
  { name: "Summary", rowCount: 2, columnCount: 2, actualColumnCount: 2, populatedCells: 4 },
  { name: "Q1 Sales/2026", rowCount: 3, columnCount: 3, actualColumnCount: 3, populatedCells: 9 },
];

describe("excel captureImage", () => {
  it("resolves sheet targets by encoded name, raw name, 1-based index, or default", () => {
    expect(resolveExcelCaptureSheet(SHEETS, undefined)).toBe(0);
    expect(resolveExcelCaptureSheet(SHEETS, "sheet:Summary")).toBe(0);
    expect(resolveExcelCaptureSheet(SHEETS, `sheet:${encodeURIComponent("Q1 Sales/2026")}`)).toBe(1);
    expect(resolveExcelCaptureSheet(SHEETS, "sheet:Q1 Sales/2026")).toBe(1);
    expect(resolveExcelCaptureSheet(SHEETS, "sheet:2")).toBe(1);
    expect(resolveExcelCaptureSheet(SHEETS, "page:2")).toBe(1);
    expect(resolveExcelCaptureSheet(SHEETS, "2")).toBe(1);

    for (const bad of ["sheet:Missing", "sheet:0", "sheet:3", "page:0", "invalid"]) {
      expect(() => resolveExcelCaptureSheet(SHEETS, bad)).toThrow(AgentError);
    }
  });

  it("captures a worksheet to PNG with abort and dispose guards", async () => {
    const getPage = vi.fn(() => ({
      rowOffset: 0,
      rows: [["Item", "Amount"], ["Widget", "42"]],
    }));
    const session: ExcelSession = { sheets: SHEETS, getPage, dispose: vi.fn() };
    const ctx2d = { fillStyle: "", font: "", fillRect: vi.fn(), fillText: vi.fn(), drawImage: vi.fn() };
    const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx2d as unknown as CanvasRenderingContext2D);
    const toBlobSpy = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (cb, type) {
      cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: type ?? "image/png" }));
    });
    vi.stubGlobal("Image", class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    });

    try {
      const open = new AbortController();
      const blob = await captureExcelSheet(session, "en", "Empty", { target: "sheet:2", maxDimension: 512 }, open.signal, () => false);
      expect(blob.type).toBe("image/png");
      expect(getPage).toHaveBeenCalledWith(1, 0, 40, "en");

      await expect(
        captureExcelSheet(session, "en", "Empty", { target: "sheet:2", maxDimension: 512 }, open.signal, () => true),
      ).rejects.toBeInstanceOf(ViewerError);
    } finally {
      getCtxSpy.mockRestore();
      toBlobSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

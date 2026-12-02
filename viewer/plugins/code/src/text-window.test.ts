import { describe, expect, it } from "vitest";

import {
  MAX_ROW_BYTES,
  WINDOW_BYTES,
  alignUtf8End,
  alignUtf8Start,
  computeWindowRange,
  decodeWindowRow,
  findRowIndexForByte,
  isByteCoveredByWindow,
  nextByteAfterRow,
  parseTextWindow,
} from "./text-window";

const encoder = new TextEncoder();

describe("text-window", () => {
  it("aligns UTF-8 boundaries across 3-byte CJK and 4-byte emoji characters", () => {
    const raw = encoder.encode("A中🚀B");
    // A(1) 中(3: 1..4) 🚀(4: 4..8) B(1: 8..9)
    expect(alignUtf8Start(raw, 0)).toBe(0);
    expect(alignUtf8Start(raw, 2)).toBe(4); // mid '中' -> '🚀'
    expect(alignUtf8Start(raw, 5)).toBe(8); // mid '🚀' -> 'B'

    expect(alignUtf8End(raw, 3)).toBe(1); // truncated '中' -> after 'A'
    expect(alignUtf8End(raw, 4)).toBe(4); // complete '中'
    expect(alignUtf8End(raw, 7)).toBe(4); // truncated '🚀' -> after '中'
    expect(alignUtf8End(raw, 8)).toBe(8); // complete '🚀'
  });

  it("parses LF, CRLF, CR, and trailing empty lines with exact 1-based line numbers at startByte 0", () => {
    const bytes = encoder.encode("alpha\nbeta\r\ngamma\r\n");
    const win = parseTextWindow(bytes, 0, bytes.byteLength);
    expect(win.rows.map((r) => decodeWindowRow(win, r))).toEqual(["alpha", "beta", "gamma"]);
    expect(win.rows.map((r) => r.lineNumber)).toEqual([1, 2, 3]);
    expect(win.rows.every((r) => !r.isContinuation)).toBe(true);

    // Trailing blank line at end of chunk must stay empty, not include '\n'
    const withBlank = encoder.encode("one\n\n");
    const blankWin = parseTextWindow(withBlank, 0, withBlank.byteLength);
    expect(blankWin.rows.map((r) => decodeWindowRow(blankWin, r))).toEqual(["one", ""]);
    expect(blankWin.rows.map((r) => r.lineNumber)).toEqual([1, 2]);
  });

  it("aligns mid-file windows to complete lines and omits unknown line numbers", () => {
    const full = encoder.encode("partial-head\nline-A\nline-B\npartial-tail");
    const startByte = 1000;
    const win = parseTextWindow(full, startByte, startByte + full.byteLength + 500);

    expect(win.rows.map((r) => decodeWindowRow(win, r))).toEqual(["line-A", "line-B"]);
    expect(win.rows.every((r) => r.lineNumber === undefined)).toBe(true);
    expect(win.rows[0].byteOffset).toBe(startByte + "partial-head\n".length);
  });

  it("splits very long single-line minified text on UTF-8 boundaries into continuation rows", () => {
    const unit = "中文1234"; // 10 bytes per repeat
    const longLine = unit.repeat(500); // 5000 bytes > 2 * MAX_ROW_BYTES
    const bytes = encoder.encode(longLine);
    const win = parseTextWindow(bytes, 0, bytes.byteLength);

    expect(win.rows.length).toBeGreaterThanOrEqual(3);
    expect(win.rows[0].isContinuation).toBe(false);
    expect(win.rows[0].lineNumber).toBe(1);
    expect(win.rows.slice(1).every((r) => r.isContinuation && r.lineNumber === undefined)).toBe(true);
    expect(win.rows.every((r) => r.sliceEnd - r.sliceStart <= MAX_ROW_BYTES)).toBe(true);

    const reconstructed = win.rows.map((r) => decodeWindowRow(win, r)).join("");
    expect(reconstructed).toBe(longLine);
    expect(reconstructed).not.toContain("\uFFFD");
  });

  it("computes bounded window ranges, coverage, and binary search lookup", () => {
    const fileSize = 10 * 1024 * 1024;
    expect(computeWindowRange(0, fileSize)).toEqual([0, WINDOW_BYTES]);
    expect(computeWindowRange(fileSize, fileSize, true)).toEqual([fileSize - WINDOW_BYTES, fileSize]);

    const [midStart, midEnd] = computeWindowRange(5 * 1024 * 1024, fileSize);
    expect(midEnd - midStart).toBe(WINDOW_BYTES);
    expect(midStart).toBeLessThan(5 * 1024 * 1024);
    expect(midEnd).toBeGreaterThan(5 * 1024 * 1024);

    const fullWinBytes = new Uint8Array(WINDOW_BYTES);
    fullWinBytes.fill(0x61); // 'a'
    const fullWin = parseTextWindow(fullWinBytes, 0, fileSize);
    expect(isByteCoveredByWindow(fullWin, 0)).toBe(true);
    expect(isByteCoveredByWindow(fullWin, 100 * 1024)).toBe(true);
    expect(isByteCoveredByWindow(fullWin, 5 * 1024 * 1024)).toBe(false);

    const bytes = encoder.encode("aaa\nbbb\nccc\n");
    const win = parseTextWindow(bytes, 0, bytes.byteLength);
    expect(findRowIndexForByte(win.rows, 0)).toBe(0);
    expect(findRowIndexForByte(win.rows, 4)).toBe(1);
    expect(findRowIndexForByte(win.rows, 999)).toBe(2);
  });

  it("computes exact nextByteAfterRow across CRLF, LF, CR, and wrapped continuation rows", () => {
    const crlfBytes = encoder.encode("row1\r\nrow2\r\nrow3\r\n");
    const crlfWin = parseTextWindow(crlfBytes, 0, crlfBytes.byteLength + 100);
    expect(nextByteAfterRow(crlfWin, 0)).toBe(crlfWin.rows[1].byteOffset);
    expect(nextByteAfterRow(crlfWin, 1)).toBe(crlfWin.rows[2].byteOffset);
    // End of window with CRLF terminator must advance by +2, not +1
    expect(nextByteAfterRow(crlfWin, 2)).toBe(crlfBytes.byteLength);

    const crBytes = encoder.encode("a\rb\r");
    const crWin = parseTextWindow(crBytes, 100, 100 + crBytes.byteLength + 50);
    expect(nextByteAfterRow(crWin, 0)).toBe(crWin.rows[1].byteOffset);
    expect(nextByteAfterRow(crWin, 1)).toBe(100 + crBytes.byteLength);

    // Wrapped continuation rows have 0-byte separator between segments and at mid-line window end
    const longLine = new Uint8Array(MAX_ROW_BYTES * 2 + 100).fill(0x61); // 'a'
    const wrappedWin = parseTextWindow(longLine, 0, longLine.byteLength + 500);
    expect(wrappedWin.rows.length).toBe(3);
    expect(nextByteAfterRow(wrappedWin, 0)).toBe(MAX_ROW_BYTES);
    expect(nextByteAfterRow(wrappedWin, 1)).toBe(MAX_ROW_BYTES * 2);
    expect(nextByteAfterRow(wrappedWin, 2)).toBe(longLine.byteLength);
  });
});

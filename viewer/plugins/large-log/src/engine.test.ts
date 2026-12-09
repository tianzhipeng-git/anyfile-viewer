import { describe, expect, it } from "vitest";

import {
  detectFileMode,
  detectLogLevel,
  parseDelimitedLine,
} from "./format";
import {
  runStreamingSearch,
  type ByteChunkReader,
} from "./search-engine";
import { parseLogWindow } from "./window";

function readerFromText(text: string, forcedChunkSize?: number): ByteChunkReader {
  const bytes = new TextEncoder().encode(text);
  return {
    size: bytes.byteLength,
    async read(offset: number, length: number): Promise<Uint8Array> {
      const len = forcedChunkSize ? Math.min(length, forcedChunkSize) : length;
      return bytes.subarray(offset, Math.min(bytes.byteLength, offset + len));
    },
  };
}

describe("large-log format & level detection", () => {
  it("detects modes from extension and JSONL content", () => {
    expect(detectFileMode("server.log", "2026-01-01 INFO hello")).toBe("log");
    expect(detectFileMode("server.log", '{"level":"info","msg":"a"}\n{"level":"error","msg":"b"}')).toBe("jsonl");
    expect(detectFileMode("events.ndjson", '{"a":1}')).toBe("jsonl");
    expect(detectFileMode("metrics.csv", "a,b\n1,2")).toBe("csv");
    expect(detectFileMode("metrics.tsv", "a\tb\n1\t2")).toBe("tsv");
    expect(detectFileMode("readme.txt", "plain paragraph without levels")).toBe("text");
  });

  it("detects text and JSON (string + numeric pino) log levels", () => {
    expect(detectLogLevel("2026-12-09 FATAL [core] panic")).toBe("fatal");
    expect(detectLogLevel("2026-12-09 [ERROR] timeout")).toBe("error");
    expect(detectLogLevel("level=warning msg=slow")).toBe("warn");
    expect(detectLogLevel("INFO started")).toBe("info");
    expect(detectLogLevel("DEBUG cache miss")).toBe("debug");
    expect(detectLogLevel("TRACE enter fn")).toBe("trace");
    expect(detectLogLevel('{"level":"error","msg":"boom"}')).toBe("error");
    expect(detectLogLevel('{"level":60,"msg":"oom"}')).toBe("fatal");
    expect(detectLogLevel('{"level":20,"msg":"dbg"}')).toBe("debug");
    expect(detectLogLevel("plain unlabelled line")).toBe("unknown");
  });

  it("parses RFC 4180 CSV/TSV lines with quotes and escaped quotes", () => {
    expect(parseDelimitedLine('1,"hello, ""world""",ok', ",")).toEqual(["1", 'hello, "world"', "ok"]);
    expect(parseDelimitedLine("col1\tcol2\tcol3", "\t")).toEqual(["col1", "col2", "col3"]);
  });
});

describe("parseLogWindow & streaming search", () => {
  it("parses windows cleanly across UTF-8 multi-byte boundaries and truncates very long lines", () => {
    const longLine = "A".repeat(5000);
    const raw = new TextEncoder().encode(`first 你好\n${longLine}\nthird\n`);
    const win = parseLogWindow(raw, 0, raw.byteLength);
    expect(win.rows).toHaveLength(3);
    expect(win.rows[0].lineNumber).toBe(1);
    expect(win.rows[1].truncated).toBe(true);
    expect(win.rows[1].byteLength).toBe(5000);
    expect(win.rows[2].lineNumber).toBe(3);
  });

  it("streams across tiny chunks without losing lines split across chunk boundaries", async () => {
    const text = [
      "2026-12-09 INFO  booting service",
      "2026-12-09 WARN  retrying connection id=42",
      "2026-12-09 ERROR payment failed code=E_502",
      "2026-12-09 ERROR database timeout code=E_504",
      "2026-12-09 FATAL unrecoverable crash",
    ].join("\r\n");

    // Force 17-byte chunks so every line spans multiple reads.
    const reader = readerFromText(text, 17);
    const collected: number[] = [];
    const result = await runStreamingSearch(
      reader,
      { query: "code=E_\\d+", isRegex: true, caseSensitive: true, levels: ["error"] },
      new AbortController().signal,
      (update) => {
        for (const m of update.batch) collected.push(m.lineNumber);
      },
    );

    expect(result.done).toBe(true);
    expect(result.scannedLines).toBe(5);
    expect(result.totalMatches).toBe(2);
    expect(collected).toEqual([3, 4]);
    expect(result.levelCounts).toMatchObject({ info: 1, warn: 1, error: 2, fatal: 1 });
  });

  it("caps matches at maxMatches and marks truncated", async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `ERROR line ${i}`).join("\n");
    const result = await runStreamingSearch(
      readerFromText(lines),
      { query: "ERROR", isRegex: false, caseSensitive: false, maxMatches: 10 },
      new AbortController().signal,
    );
    expect(result.totalMatches).toBe(10);
    expect(result.truncated).toBe(true);
    expect(result.scannedLines).toBe(30);
  });
});

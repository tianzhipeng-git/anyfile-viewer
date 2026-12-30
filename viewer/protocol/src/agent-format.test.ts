import { describe, expect, it } from "vitest";
import { AgentError, HARD_READ_MAX_BYTES } from "./agent";
import {
  downscaleRgba,
  paginateLines,
  paginateText,
  parsePositionCursor,
  readFilteredLines,
  readFilteredTable,
  readPagedTextDocument,
  renderMarkdownTablePage,
} from "./agent-format";
import { ViewerError, abortError, mapExtractorError } from "./index";

const ids = (content: string) => content.split("\n").slice(2).map((line) => Number(line.split("|")[1]));

function walkTable(source: readonly number[], keep: (id: number) => boolean, maxBytes: number) {
  const seen: number[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 100; page += 1) {
    const start = cursor ? Number(cursor.slice(4)) : 0;
    const result = renderMarkdownTablePage({
      columns: ["id"],
      rows: source.slice(start).map((id) => (keep(id) ? [id] : null)),
      start,
      maxBytes,
      cursorPrefix: "row:",
    });
    seen.push(...ids(result.content));
    if (!result.nextCursor) return seen;
    cursor = result.nextCursor;
  }
  throw new Error("pagination did not terminate");
}

describe("agent pagination helpers", () => {
  it("advances table cursors over source rows so filtered pages never repeat or skip", () => {
    const source = Array.from({ length: 500 }, (_, index) => index);
    const hits = source.filter((id) => id % 10 === 0);
    expect(walkTable(source, (id) => id % 10 === 0, 80)).toEqual(hits);
    expect(walkTable(source, () => true, 64)).toEqual(source);
  });

  it("advances past a filtered page with no matches and cuts a row wider than the budget", () => {
    const empty = renderMarkdownTablePage({
      columns: ["id"], rows: [null, null], start: 4, maxBytes: 100, cursorPrefix: "row:", hasMoreAfter: () => true,
    });
    expect(empty).toMatchObject({ truncated: true, nextCursor: "row:6" });
    const wide = renderMarkdownTablePage({
      columns: ["v"], rows: [["x".repeat(500)], ["y"]], start: 0, maxBytes: 40, cursorPrefix: "row:",
    });
    expect(new TextEncoder().encode(wide.content).byteLength).toBeLessThanOrEqual(40);
    expect(wide.nextCursor).toBe("row:1");
  });

  it("pages text and lines without splitting UTF-8 code points", () => {
    const text = "数据".repeat(50);
    let cursor: string | undefined;
    let rebuilt = "";
    do {
      const page = paginateText(text, cursor, 31);
      rebuilt += page.content;
      cursor = page.nextCursor;
    } while (cursor);
    expect(rebuilt).toBe(text);

    const lines = paginateLines(["a", "b", "c"], "line:1", 3);
    expect(lines).toEqual({ content: "b\nc", truncated: false });
    expect(() => paginateLines(["a"], "bogus", 10)).toThrow(/Invalid pagination cursor/);
    expect(parsePositionCursor("row.+42", "row.+")).toBe(42);
    expect(() => parsePositionCursor("rowX42", "row.")).toThrow(/Invalid pagination cursor/);
    expect(() => parsePositionCursor("line:99999999999999999999", "line:")).toThrow(/Invalid pagination cursor/);
  });
});

describe("readPagedTextDocument", () => {
  const document = (rendered: number[]) => ({
    pageCount: 50,
    header: () => "# Doc",
    page: async (index: number) => {
      rendered.push(index);
      return `## Page ${index + 1}\n\n${"x".repeat(100)}${index === 7 ? " needle" : ""}`;
    },
  });

  it("renders only the pages needed for the requested window", async () => {
    const rendered: number[] = [];
    const first = await readPagedTextDocument(document(rendered), { maxBytes: 300 });
    expect(first.truncated).toBe(true);
    expect(rendered.length).toBeLessThan(5);
    const next = await readPagedTextDocument(document([]), { maxBytes: 300, cursor: first.nextCursor });
    expect(next.content.startsWith(first.content)).toBe(false);
  });

  it("reads a page target and filters lines across the document", async () => {
    expect((await readPagedTextDocument(document([]), { target: "page:3", maxBytes: 1000 })).content).toContain("## Page 3");
    await expect(readPagedTextDocument(document([]), { target: "page:51", maxBytes: 1000 })).rejects.toMatchObject({ code: "target-not-found" });
    const chapters = { ...document([]), targetPrefix: "chapter" };
    expect((await readPagedTextDocument(chapters, { target: "chapter:2", maxBytes: 1000 })).content).toContain("## Page 2");
    await expect(readPagedTextDocument(chapters, { target: "page:2", maxBytes: 1000 })).rejects.toMatchObject({ code: "target-not-found" });
    const filtered = await readPagedTextDocument(document([]), { filter: "NEEDLE", maxBytes: 1000 });
    expect(filtered).toMatchObject({ filterApplied: true, truncated: false });
    expect(filtered.content.split("\n")).toHaveLength(1);
  });
});

describe("HARD_READ_MAX_BYTES clamping", () => {
  const overBudget = HARD_READ_MAX_BYTES * 2;
  const encoder = new TextEncoder();

  it("clamps paginateText, paginateLines, and renderMarkdownTablePage to HARD_READ_MAX_BYTES", () => {
    const bigText = "a".repeat(HARD_READ_MAX_BYTES + 1024);
    const pagedText = paginateText(bigText, undefined, overBudget);
    expect(pagedText.truncated).toBe(true);
    expect(pagedText.nextCursor).toBe(`offset:${HARD_READ_MAX_BYTES}`);
    expect(encoder.encode(pagedText.content).byteLength).toBe(HARD_READ_MAX_BYTES);

    const lines = Array.from({ length: 4000 }, (_, i) => `${i}:${"b".repeat(90)}`);
    const pagedLines = paginateLines(lines, undefined, overBudget);
    expect(pagedLines.truncated).toBe(true);
    expect(pagedLines.nextCursor).toMatch(/^line:\d+$/);
    expect(encoder.encode(pagedLines.content).byteLength).toBeLessThanOrEqual(HARD_READ_MAX_BYTES);

    const rows = Array.from({ length: 4000 }, (_, i) => [i, "c".repeat(90)]);
    const pagedTable = renderMarkdownTablePage({
      columns: ["id", "val"],
      rows,
      start: 0,
      maxBytes: overBudget,
      cursorPrefix: "row:",
    });
    expect(pagedTable.truncated).toBe(true);
    expect(pagedTable.nextCursor).toMatch(/^row:\d+$/);
    expect(encoder.encode(pagedTable.content).byteLength).toBeLessThanOrEqual(HARD_READ_MAX_BYTES);
  });
});

describe("downscaleRgba", () => {
  it("returns original image when within maxDimension", () => {
    const image = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(128) };
    expect(downscaleRgba(image, 4)).toBe(image);
    expect(downscaleRgba(image, 2)).toBe(image);
  });

  it("box-filters rectangular RGBA images to fit maxDimension", () => {
    // 4x2 image: left 2x2 block = (100, 0, 0, 255), right 2x2 block = (0, 200, 0, 255)
    const data = new Uint8ClampedArray(4 * 2 * 4);
    for (let y = 0; y < 2; y += 1) {
      for (let x = 0; x < 4; x += 1) {
        const i = (y * 4 + x) * 4;
        if (x < 2) {
          data[i] = 100;
          data[i + 3] = 255;
        } else {
          data[i + 1] = 200;
          data[i + 3] = 255;
        }
      }
    }
    const scaled = downscaleRgba({ width: 4, height: 2, data }, 2);
    expect(scaled.width).toBe(2);
    expect(scaled.height).toBe(1);
    expect(Array.from(scaled.data)).toEqual([100, 0, 0, 255, 0, 200, 0, 255]);
  });

  it("rejects non-positive or non-finite maxDimension with invalid-argument", () => {
    const image = { width: 2, height: 2, data: new Uint8ClampedArray(16) };
    for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => downscaleRgba(image, bad)).toThrowError(
        expect.objectContaining({ code: "invalid-argument" }),
      );
    }
  });
});

describe("readFilteredLines and readFilteredTable", () => {
  it("filters and paginates lines with filterApplied flag", () => {
    const lines = ["Alpha", "Beta needle", "Gamma", "Delta NEEDLE"];
    const unfiltered = readFilteredLines(lines, { maxBytes: 1024 }, "test-plugin");
    expect(unfiltered).toEqual({
      content: lines.join("\n"),
      contentType: "markdown",
      truncated: false,
    });
    const filtered = readFilteredLines(lines, { filter: " needle ", maxBytes: 1024 }, "test-plugin", "text");
    expect(filtered).toEqual({
      content: "Beta needle\nDelta NEEDLE",
      contentType: "text",
      truncated: false,
      filterApplied: true,
    });
  });

  it("filters and paginates table rows and rejects out-of-range cursors", () => {
    const rows = [
      ["1", "alpha"],
      ["2", "beta"],
      ["3", "ALPHA-2"],
    ];
    const filtered = readFilteredTable(["id", "name"], rows, { filter: "alpha", maxBytes: 1024 }, "test-plugin");
    expect(filtered.filterApplied).toBe(true);
    expect(filtered.content).toContain("| 1 | alpha |");
    expect(filtered.content).not.toContain("| 2 | beta |");
    expect(filtered.content).toContain("| 3 | ALPHA-2 |");
    expect(() => readFilteredTable(["id", "name"], rows, { cursor: "row:9", maxBytes: 1024 }, "test-plugin"))
      .toThrowError(expect.objectContaining({ code: "target-not-found", pluginId: "test-plugin" }));
  });
});

describe("mapExtractorError", () => {
  it("rethrows AgentError and abort errors unchanged", () => {
    const existing = new AgentError("encrypted-file", "locked", { pluginId: "p" });
    expect(() => mapExtractorError(existing, "p")).toThrow(existing);
    const aborted = abortError();
    expect(() => mapExtractorError(aborted, "p")).toThrow(aborted);
  });

  it("maps ViewerError, WebAssembly.RuntimeError, custom classifiers, and fallback errors", () => {
    expect(() => mapExtractorError(new ViewerError("resource-limit", "too big"), "p"))
      .toThrowError(expect.objectContaining({ code: "resource-limit", message: "too big", pluginId: "p" }));
    expect(() => mapExtractorError(new ViewerError("unsupported-environment", "no wasm"), "p"))
      .toThrowError(expect.objectContaining({ code: "runtime-unavailable", message: "no wasm", pluginId: "p" }));
    expect(() => mapExtractorError(new ViewerError("missing-related-file", "missing"), "p", { viewerErrorPrefix: "EPUB: " }))
      .toThrowError(expect.objectContaining({ code: "missing-related-file", message: "EPUB: missing", pluginId: "p" }));
    expect(() => mapExtractorError(new WebAssembly.RuntimeError("oom"), "p", { messages: { "resource-limit": "WASM limit." } }))
      .toThrowError(expect.objectContaining({ code: "resource-limit", message: "WASM limit.", pluginId: "p" }));
    expect(() => mapExtractorError(new Error("boom"), "p", { fallbackMessage: "Bad file." }))
      .toThrowError(expect.objectContaining({ code: "invalid-file", message: "Bad file.", pluginId: "p" }));
    expect(() => mapExtractorError(new Error("boom"), "p", { fallbackMessage: "Bad file.", preserveErrorMessage: true }))
      .toThrowError(expect.objectContaining({ code: "invalid-file", message: "boom", pluginId: "p" }));
    expect(() => mapExtractorError(new Error("protected"), "p", {
      classify: (err) => err instanceof Error && err.message === "protected"
        ? new AgentError("encrypted-file", "Encrypted.", { pluginId: "p", cause: err })
        : undefined,
    })).toThrowError(expect.objectContaining({ code: "encrypted-file", message: "Encrypted.", pluginId: "p" }));
  });
});

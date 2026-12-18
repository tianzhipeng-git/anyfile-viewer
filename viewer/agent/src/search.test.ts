// @vitest-environment node
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AgentError,
  type ExtractContext,
  type StructuredExtractor,
} from "@anyfile/viewer-protocol";
import { AgentService } from "./agent-core";
import { runCli } from "./cli-main";
import { runMcpServer } from "./mcp";
import {
  MAX_SEARCH_TARGETS,
  extractSnippet,
  formatSearchMarkdown,
  normalizeSearchParams,
  searchExtractor,
} from "./search";

const AGENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(AGENT_ROOT, "../..");
const PDF_MULTIPAGE = resolve(REPO_ROOT, "viewer/plugins/pdf/examples/multipage-outline.pdf");
const PDF_EXTRAS = resolve(REPO_ROOT, "viewer/plugins/pdf/examples/form-annotations-attachments.pdf");
const SQLITE_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/sqlite/examples/sample.sqlite");
const EXCEL_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/excel/examples/demo.xlsx");
const PST_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/pst/examples/dist-list.pst");
const CAD2D_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/cad-2d/examples/sample.dxf");
const MKV_SUBTITLE_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/non-native-video/examples/mkv-avc-aac-subtitles.mkv");
const IMAGE_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/browser-image/examples/animated.webp");

function dummyContext(): ExtractContext {
  const bytes = new Uint8Array();
  return {
    source: {
      name: "dummy.bin",
      size: 0,
      read: async () => bytes,
      readSync: () => 0,
    },
    file: new File([bytes], "dummy.bin"),
    vendor: {
      url: async () => "",
      bytes: async () => bytes,
    },
    signal: new AbortController().signal,
  };
}

describe("searchExtractor unit tests", () => {
  it("validates search parameters", () => {
    expect(() => normalizeSearchParams({ query: "   " })).toThrowError(/non-empty string/);
    expect(() => normalizeSearchParams({ query: "ok", targets: [] })).toThrowError(/non-empty array/);
    expect(() => normalizeSearchParams({ query: "ok", targets: ["a", ""] })).toThrowError(/non-empty array/);
    const tooMany = Array.from({ length: MAX_SEARCH_TARGETS + 1 }, (_, i) => `t:${i}`);
    expect(() => normalizeSearchParams({ query: "ok", targets: tooMany })).toThrowError(/at most/);

    const norm = normalizeSearchParams({
      query: "  Needle  ",
      targets: ["a", "b", "a"],
      caseSensitive: true,
      maxMatches: 9999,
      maxMatchesPerTarget: 500,
    });
    expect(norm.query).toBe("Needle");
    expect(norm.targets).toEqual(["a", "b"]);
    expect(norm.caseSensitive).toBe(true);
    expect(norm.maxMatches).toBe(500);
    expect(norm.maxMatchesPerTarget).toBe(100);
  });

  it("extracts bounded snippets centered around the match", () => {
    const prefix = "a".repeat(250);
    const suffix = "z".repeat(250);
    const line = `${prefix}TARGET_WORD${suffix}`;
    const snippet = extractSnippet(line, 250, "TARGET_WORD".length, 80);
    expect(snippet).toContain("TARGET_WORD");
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
    expect(snippet.length).toBeLessThanOrEqual(82);
  });

  it("scans multiple targets, respects per-target and total caps, skips attachments and unreadable targets", async () => {
    const extractor: StructuredExtractor = {
      async inspect() {
        return {
          metadata: {},
          targets: [
            { id: "page:1", title: "Page 1", kind: "page" },
            { id: "page:2", title: "Page 2", kind: "page" },
            { id: "attachment:1", title: "invoice.xml", kind: "attachment" },
            { id: "broken", title: "Unreadable", kind: "entry" },
            { id: "page:3", title: "Page 3", kind: "page" },
          ],
        };
      },
      async read(_ctx, params) {
        if (params.target === "page:1") {
          return {
            content: ["alpha one", "alpha two", "alpha three", "alpha four"].join("\n"),
            contentType: "markdown",
            truncated: false,
            filterApplied: true,
          };
        }
        if (params.target === "page:2") {
          return {
            content: "nothing relevant here",
            contentType: "markdown",
            truncated: false,
          };
        }
        if (params.target === "broken") {
          throw new AgentError("target-not-found", "Cannot read broken target");
        }
        if (params.target === "page:3") {
          return {
            content: "Final Alpha mention on page 3",
            contentType: "markdown",
            truncated: false,
          };
        }
        throw new AgentError("target-not-found", `Unexpected target: ${params.target}`);
      },
    };

    const result = await searchExtractor("mock-plugin", extractor, dummyContext(), {
      query: "alpha",
      maxMatchesPerTarget: 2,
      maxMatches: 10,
    });
    expect(result.pluginId).toBe("mock-plugin");
    expect(result.totalMatches).toBe(3);
    expect(result.targetsScanned).toBe(3);
    expect(result.targetsTotal).toBe(4);
    expect(result.targetsSkipped).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.hits).toEqual([
      {
        target: "page:1",
        title: "Page 1",
        kind: "page",
        matches: ["alpha one", "alpha two"],
        hasMoreInTarget: true,
      },
      {
        target: "page:3",
        title: "Page 3",
        kind: "page",
        matches: ["Final Alpha mention on page 3"],
      },
    ]);

    const caseSensitive = await searchExtractor("mock-plugin", extractor, dummyContext(), {
      query: "Alpha",
      caseSensitive: true,
    });
    expect(caseSensitive.totalMatches).toBe(1);
    expect(caseSensitive.hits.map((h) => h.target)).toEqual(["page:3"]);

    // Explicit invalid target propagates target-not-found.
    await expect(
      searchExtractor("mock-plugin", extractor, dummyContext(), {
        query: "alpha",
        targets: ["broken"],
      }),
    ).rejects.toMatchObject({ code: "target-not-found" });
  });

  it("follows nextCursor pagination within a target and deduplicates repeated markdown table headers", async () => {
    const extractor: StructuredExtractor = {
      async inspect() {
        return {
          metadata: {},
          targets: [{ id: "sheet:Data", title: "Data", kind: "sheet" }],
        };
      },
      async read(_ctx, params) {
        if (!params.cursor) {
          return {
            content: [
              "| Row | Name | Note |",
              "| --- | --- | --- |",
              "| 1 | NameMatchOne | ok |",
            ].join("\n"),
            contentType: "markdown",
            truncated: true,
            nextCursor: "row:2",
          };
        }
        return {
          content: [
            "| Row | Name | Note |",
            "| --- | --- | --- |",
            "| 2 | NameMatchTwo | ok |",
          ].join("\n"),
          contentType: "markdown",
          truncated: false,
        };
      },
    };

    const result = await searchExtractor("mock-table", extractor, dummyContext(), {
      query: "Name",
    });
    expect(result.totalMatches).toBe(3);
    expect(result.hits[0]?.matches).toEqual([
      "| Row | Name | Note |",
      "| 1 | NameMatchOne | ok |",
      "| 2 | NameMatchTwo | ok |",
    ]);
  });

  it("falls back to default target when inspect returns no targets and formats markdown", async () => {
    const extractor: StructuredExtractor = {
      async inspect() {
        return { metadata: {}, targets: [] };
      },
      async read() {
        return { content: "hello world\nsecond line", contentType: "text", truncated: false };
      },
    };
    const found = await searchExtractor("mock-single", extractor, dummyContext(), { query: "hello" });
    expect(found.totalMatches).toBe(1);
    expect(found.hits[0]).toEqual({ matches: ["hello world"] });
    expect(formatSearchMarkdown(found)).toContain("## (default)");
    expect(formatSearchMarkdown(found)).toContain("- hello world");

    const empty = await searchExtractor("mock-single", extractor, dummyContext(), { query: "missing" });
    expect(empty.totalMatches).toBe(0);
    expect(formatSearchMarkdown(empty)).toContain('No matches for "missing"');
  });
});

describe("@anyfile/agent cross-target search integration", { timeout: 60_000 }, () => {
  let tempDir = "";

  beforeAll(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "anyfile-agent-search-"));
  });

  afterAll(async () => {
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  });

  it("searches across pages, forms, annotations, sheets, tables, and folders via AgentService", async () => {
    const service = new AgentService({ allowedRoots: [REPO_ROOT], persistent: true });
    try {
      // Multi-page PDF: finds keyword on page:2 without needing to know which page it is on.
      const pdfHit = await service.searchFile(PDF_MULTIPAGE, { query: "lighthouse" });
      expect(pdfHit.pluginId).toBe("pdfjs-pdf");
      expect(pdfHit.targetsScanned).toBe(3);
      expect(pdfHit.hits.map((h) => h.target)).toEqual(["page:2"]);
      expect(pdfHit.hits[0]?.matches[0]).toContain("Lighthouse");

      // PDF with AcroForm, annotations, and attachments: skips attachment targets without failing.
      const pdfExtras = await service.searchFile(PDF_EXTRAS, { query: "Alice" });
      expect(pdfExtras.pluginId).toBe("pdfjs-pdf");
      expect(pdfExtras.targetsSkipped).toBeGreaterThanOrEqual(1);
      expect(pdfExtras.totalMatches).toBeGreaterThan(0);

      // SQLite database: searches across schema and all tables in one call.
      const sqliteHit = await service.searchFile(SQLITE_SAMPLE, { query: "Alice" });
      expect(sqliteHit.pluginId).toBe("sqlite-database");
      expect(sqliteHit.hits.some((h) => h.target === "table:users")).toBe(true);

      // Excel workbook: scans all sheets in one call.
      const excelHit = await service.searchFile(EXCEL_SAMPLE, { query: "a", maxMatchesPerTarget: 2, maxMatches: 6 });
      expect(excelHit.pluginId).toBe("excel-workbook");
      expect(excelHit.targetsScanned).toBeGreaterThan(0);
      expect(excelHit.totalMatches).toBeGreaterThan(0);

      // Outlook PST: scans folders in one call.
      const pstHit = await service.searchFile(PST_SAMPLE, { query: "list" });
      expect(pstHit.pluginId).toBe("outlook-pst");
      expect(pstHit.targetsScanned).toBeGreaterThan(0);

      // DXF CAD drawing: scans summary, layers, entities, and layer targets.
      const cadHit = await service.searchFile(CAD2D_SAMPLE, { query: "WALLS" });
      expect(cadHit.pluginId).toBe("cad-2d");
      expect(cadHit.totalMatches).toBeGreaterThan(0);

      // MKV video with embedded subtitles: searches metadata and subtitle targets.
      const mkvHit = await service.searchFile(MKV_SUBTITLE_SAMPLE, { query: "Hello from AnyFile" });
      expect(mkvHit.pluginId).toBe("non-native-video");
      expect(mkvHit.totalMatches).toBeGreaterThan(0);
      expect(mkvHit.hits.some((h) => h.target === "subtitle:1")).toBe(true);

      // Non-readable plugin returns unsupported-capability.
      await expect(service.searchFile(IMAGE_SAMPLE, { query: "webp" })).rejects.toMatchObject({
        code: "unsupported-capability",
      });
    } finally {
      await service.dispose();
    }
  });

  it("supports CLI `anyfile search` in markdown, --json, --out, and --target modes", async () => {
    const capture = async (args: string[]) => {
      const stdout: string[] = [];
      const stderr: string[] = [];
      const outSpy = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => {
        stdout.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
        return true;
      }) as typeof process.stdout.write);
      const errSpy = vi.spyOn(process.stderr, "write").mockImplementation(((chunk: string | Uint8Array) => {
        stderr.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
        return true;
      }) as typeof process.stderr.write);
      try {
        const exitCode = await runCli(args);
        return { exitCode, stdout: stdout.join(""), stderr: stderr.join("") };
      } finally {
        outSpy.mockRestore();
        errSpy.mockRestore();
      }
    };

    const md = await capture(["search", PDF_MULTIPAGE, "--query", "Lighthouse"]);
    expect(md.exitCode).toBe(0);
    expect(md.stdout).toContain("## page:2");
    expect(md.stdout).toContain("Lighthouse");

    const jsonRes = await capture(["search", PDF_MULTIPAGE, "--query", "alpha", "--target", "page:3", "--json"]);
    expect(jsonRes.exitCode).toBe(0);
    const parsed = JSON.parse(jsonRes.stdout);
    expect(parsed.targetsScanned).toBe(1);
    expect(parsed.hits).toHaveLength(1);
    expect(parsed.hits[0].target).toBe("page:3");

    const outPath = join(tempDir, "search-out.md");
    const outRes = await capture(["search", SQLITE_SAMPLE, "--query", "Alice", "--out", outPath]);
    expect(outRes.exitCode).toBe(0);
    expect(JSON.parse(outRes.stdout)).toMatchObject({ out: outPath, pluginId: "sqlite-database" });
    expect(await readFile(outPath, "utf8")).toContain("Alice");

    const missingQuery = await capture(["search", SQLITE_SAMPLE]);
    expect(missingQuery.exitCode).toBe(1);
    expect(JSON.parse(missingQuery.stderr).code).toBe("invalid-argument");
  });

  it("serves MCP `search_file` tool over stdio", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const responses: Array<{ id?: number | string | null; result?: unknown }> = [];
    let buffer = "";
    output.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim()) responses.push(JSON.parse(line));
      }
    });

    const serverPromise = runMcpServer({ allowedRoots: [REPO_ROOT], input, output });
    const send = (req: Record<string, unknown>) => input.write(`${JSON.stringify({ jsonrpc: "2.0", ...req })}\n`);
    send({
      id: 1,
      method: "tools/call",
      params: { name: "search_file", arguments: { path: PDF_MULTIPAGE, query: "Lighthouse" } },
    });
    send({
      id: 2,
      method: "tools/call",
      params: { name: "search_file", arguments: { path: PDF_MULTIPAGE, query: "   " } },
    });
    input.end();

    expect(await serverPromise).toBe(0);
    const hitMsg = responses.find((r) => r.id === 1)?.result as { content: Array<{ text: string }>; isError?: boolean };
    expect(hitMsg.isError).toBeFalsy();
    const hitJson = JSON.parse(hitMsg.content[0].text);
    expect(hitJson.pluginId).toBe("pdfjs-pdf");
    expect(hitJson.hits.map((h: { target: string }) => h.target)).toEqual(["page:2"]);

    const errMsg = responses.find((r) => r.id === 2)?.result as { content: Array<{ text: string }>; isError?: boolean };
    expect(errMsg.isError).toBe(true);
    expect(JSON.parse(errMsg.content[0].text).code).toBe("invalid-argument");
  });
});

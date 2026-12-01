import {
  AgentError,
  HARD_READ_MAX_BYTES,
  abortError,
  isViewerAbortError,
  markdownDocumentHeader,
  paginateLines,
  parsePositionCursor,
  readBlob,
  renderMarkdownTablePage,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import { parseFontDirectory, type FontDirectory, type FontTable } from "./directory";
import { readFont, type FontInfo } from "./metadata";

const PLUGIN_ID = "font-viewer";
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_TABLE_BYTES = 1024 * 1024;

interface ExtraFontMetrics {
  readonly ascender?: number;
  readonly descender?: number;
  readonly lineGap?: number;
  readonly advanceWidthMax?: number;
  readonly numberOfHMetrics?: number;
  readonly typoAscender?: number;
  readonly typoDescender?: number;
  readonly typoLineGap?: number;
  readonly firstCharIndex?: number;
  readonly lastCharIndex?: number;
  readonly unicodeRanges: readonly string[];
}

const UNICODE_RANGE_BITS: readonly (readonly [number, string])[] = [
  [0, "Basic Latin (U+0000–007F)"],
  [1, "Latin-1 Supplement (U+0080–00FF)"],
  [2, "Latin Extended-A (U+0100–017F)"],
  [3, "Latin Extended-B (U+0180–024F)"],
  [4, "IPA Extensions (U+0250–02AF)"],
  [5, "Spacing Modifier Letters (U+02B0–02FF)"],
  [6, "Combining Diacritical Marks (U+0300–036F)"],
  [7, "Greek and Coptic (U+0370–03FF)"],
  [9, "Cyrillic (U+0400–04FF)"],
  [10, "Armenian (U+0530–058F)"],
  [11, "Hebrew (U+0590–05FF)"],
  [13, "Arabic (U+0600–06FF)"],
  [15, "Devanagari (U+0900–097F)"],
  [24, "Thai (U+0E00–0E7F)"],
  [29, "Latin Extended Additional (U+1E00–1EFF)"],
  [31, "General Punctuation (U+2000–206F)"],
  [33, "Currency Symbols (U+20A0–20CF)"],
  [35, "Letterlike Symbols (U+2100–214F)"],
  [37, "Arrows (U+2190–21FF)"],
  [38, "Mathematical Operators (U+2200–22FF)"],
  [45, "Geometric Shapes (U+25A0–25FF)"],
  [46, "Miscellaneous Symbols (U+2600–26FF)"],
  [48, "CJK Symbols and Punctuation (U+3000–303F)"],
  [49, "Hiragana (U+3040–309F)"],
  [50, "Katakana (U+30A0–30FF)"],
  [51, "Bopomofo (U+3100–312F)"],
  [56, "Hangul Syllables (U+AC00–D7AF)"],
  [57, "Non-Plane 0 (U+10000–10FFFF)"],
  [59, "CJK Unified Ideographs (U+4E00–9FFF)"],
  [60, "Private Use Area (U+E000–F8FF)"],
  [61, "CJK Compatibility Ideographs (U+F900–FAFF)"],
  [68, "Halfwidth and Fullwidth Forms (U+FF00–FFEF)"],
];

async function inflateBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readTableBytes(bytes: Uint8Array, directory: FontDirectory, tag: string): Promise<Uint8Array | null> {
  const table = directory.tables.find((item) => item.tag === tag);
  if (!table || directory.container === "woff2" || table.origLength > MAX_TABLE_BYTES) return null;
  const stored = bytes.subarray(table.offset, table.offset + table.length);
  if (table.length === table.origLength) return stored;
  try {
    const data = await inflateBytes(stored);
    return data.byteLength === table.origLength ? data : null;
  } catch {
    return null;
  }
}

function decodeUnicodeRangeBits(view: DataView): string[] {
  if (view.byteLength < 58) return [];
  const words = [view.getUint32(42), view.getUint32(46), view.getUint32(50), view.getUint32(54)];
  const ranges: string[] = [];
  for (const [bit, label] of UNICODE_RANGE_BITS) {
    const word = words[Math.floor(bit / 32)];
    if ((word & (1 << (bit % 32))) !== 0) ranges.push(label);
  }
  return ranges;
}

async function readExtraMetrics(bytes: Uint8Array, directory: FontDirectory): Promise<ExtraFontMetrics> {
  const [hhea, os2] = await Promise.all([
    readTableBytes(bytes, directory, "hhea"),
    readTableBytes(bytes, directory, "OS/2"),
  ]);
  let ascender: number | undefined;
  let descender: number | undefined;
  let lineGap: number | undefined;
  let advanceWidthMax: number | undefined;
  let numberOfHMetrics: number | undefined;
  if (hhea && hhea.byteLength >= 36) {
    const view = new DataView(hhea.buffer, hhea.byteOffset, hhea.byteLength);
    ascender = view.getInt16(4);
    descender = view.getInt16(6);
    lineGap = view.getInt16(8);
    advanceWidthMax = view.getUint16(10);
    numberOfHMetrics = view.getUint16(34);
  }

  let typoAscender: number | undefined;
  let typoDescender: number | undefined;
  let typoLineGap: number | undefined;
  let firstCharIndex: number | undefined;
  let lastCharIndex: number | undefined;
  let unicodeRanges: string[] = [];
  if (os2 && os2.byteLength >= 78) {
    const view = new DataView(os2.buffer, os2.byteOffset, os2.byteLength);
    unicodeRanges = decodeUnicodeRangeBits(view);
    firstCharIndex = view.getUint16(64);
    lastCharIndex = view.getUint16(66);
    typoAscender = view.getInt16(68);
    typoDescender = view.getInt16(70);
    typoLineGap = view.getInt16(72);
  } else if (os2 && os2.byteLength >= 58) {
    const view = new DataView(os2.buffer, os2.byteOffset, os2.byteLength);
    unicodeRanges = decodeUnicodeRangeBits(view);
  }

  return {
    ascender,
    descender,
    lineGap,
    advanceWidthMax,
    numberOfHMetrics,
    typoAscender,
    typoDescender,
    typoLineGap,
    firstCharIndex,
    lastCharIndex,
    unicodeRanges,
  };
}

interface ParsedFont {
  readonly directory: FontDirectory;
  readonly info: FontInfo;
  readonly metrics: ExtraFontMetrics;
}

async function loadFont(context: ExtractContext): Promise<ParsedFont> {
  if (context.signal.aborted) throw abortError();
  if (context.file.size > MAX_FILE_BYTES) {
    throw new AgentError("resource-limit", "Font file exceeds the 64 MiB extraction limit.", { pluginId: PLUGIN_ID });
  }
  const bytes = await readBlob(context.file, context.signal);
  if (context.signal.aborted) throw abortError();
  const directory = parseFontDirectory(bytes, context.file.size);
  if (!directory) {
    throw new AgentError("invalid-file", "File is not a valid SFNT, WOFF, or WOFF2 font.", { pluginId: PLUGIN_ID });
  }
  try {
    const [info, metrics] = await Promise.all([
      readFont(bytes, context.file.size),
      readExtraMetrics(bytes, directory),
    ]);
    if (context.signal.aborted) throw abortError();
    return { directory, info, metrics };
  } catch (error) {
    if (error instanceof AgentError || isViewerAbortError(error)) throw error;
    throw new AgentError("invalid-file", error instanceof Error ? error.message : "Failed to parse font.", {
      pluginId: PLUGIN_ID,
      cause: error,
    });
  }
}

function formatCodePoint(code: number | undefined): string | undefined {
  if (code === undefined) return undefined;
  return `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
}

function buildOverviewLines(fileName: string, parsed: ParsedFont): string[] {
  const { directory, info, metrics } = parsed;
  const fields: Record<string, string> = {
    Container: directory.container.toUpperCase(),
    Tables: String(directory.tables.length),
  };
  if (info.metadata.family) fields.Family = info.metadata.family;
  if (info.metadata.subfamily) fields.Style = info.metadata.subfamily;
  if (info.metadata.fullName) fields["Full Name"] = info.metadata.fullName;
  if (info.metadata.version) fields.Version = info.metadata.version;
  if (info.metadata.glyphs !== undefined) fields.Glyphs = String(info.metadata.glyphs);
  if (info.metadata.unitsPerEm !== undefined) fields["Units Per Em"] = String(info.metadata.unitsPerEm);
  if (info.metadata.weight !== undefined) fields.Weight = String(info.metadata.weight);
  if (info.metadata.italic !== undefined) fields.Italic = info.metadata.italic ? "Yes" : "No";
  if (metrics.ascender !== undefined) fields.Ascender = String(metrics.ascender);
  if (metrics.descender !== undefined) fields.Descender = String(metrics.descender);
  if (metrics.lineGap !== undefined) fields["Line Gap"] = String(metrics.lineGap);
  if (metrics.numberOfHMetrics !== undefined) fields["Horizontal Metrics"] = String(metrics.numberOfHMetrics);
  if (metrics.firstCharIndex !== undefined && metrics.lastCharIndex !== undefined) {
    fields["Character Span"] = `${formatCodePoint(metrics.firstCharIndex)}–${formatCodePoint(metrics.lastCharIndex)}`;
  }

  const lines = markdownDocumentHeader(info.metadata.fullName ?? info.metadata.family ?? fileName, fields).split("\n");
  if (directory.container === "woff2") {
    lines.push("", "_Note: WOFF2 tables are Brotli-compressed; only container and table directory metadata are extracted._");
  }
  if (metrics.unicodeRanges.length > 0) {
    lines.push("", "## Unicode Ranges", "", ...metrics.unicodeRanges.map((range) => `- ${range}`));
  }
  lines.push("", "## Table Tags", "", directory.tables.map((table) => `\`${table.tag}\``).join(", "));
  return lines;
}

function buildTableDetailLines(table: FontTable, parsed: ParsedFont): string[] {
  const fields: Record<string, string> = {
    Tag: table.tag,
    Container: parsed.directory.container.toUpperCase(),
    Offset: `${table.offset} (0x${table.offset.toString(16)})`,
    "Stored Size": `${table.length} bytes`,
    "Uncompressed Size": `${table.origLength} bytes`,
  };
  const lines = markdownDocumentHeader(`Table ${table.tag}`, fields).split("\n");
  const { info, metrics } = parsed;
  if (table.tag === "name") {
    lines.push("", "## Extracted Names", "");
    if (info.metadata.family) lines.push(`- **Family**: ${info.metadata.family}`);
    if (info.metadata.subfamily) lines.push(`- **Subfamily**: ${info.metadata.subfamily}`);
    if (info.metadata.fullName) lines.push(`- **Full Name**: ${info.metadata.fullName}`);
    if (info.metadata.version) lines.push(`- **Version**: ${info.metadata.version}`);
  } else if (table.tag === "head") {
    lines.push("", "## Header Metrics", "");
    if (info.metadata.unitsPerEm !== undefined) lines.push(`- **Units Per Em**: ${info.metadata.unitsPerEm}`);
    if (info.metadata.italic !== undefined) lines.push(`- **Mac Style Italic**: ${info.metadata.italic ? "Yes" : "No"}`);
  } else if (table.tag === "maxp") {
    lines.push("", "## Glyph Summary", "");
    if (info.metadata.glyphs !== undefined) lines.push(`- **Glyph Count**: ${info.metadata.glyphs}`);
  } else if (table.tag === "hhea") {
    lines.push("", "## Horizontal Header Metrics", "");
    if (metrics.ascender !== undefined) lines.push(`- **Ascender**: ${metrics.ascender}`);
    if (metrics.descender !== undefined) lines.push(`- **Descender**: ${metrics.descender}`);
    if (metrics.lineGap !== undefined) lines.push(`- **Line Gap**: ${metrics.lineGap}`);
    if (metrics.advanceWidthMax !== undefined) lines.push(`- **Max Advance Width**: ${metrics.advanceWidthMax}`);
    if (metrics.numberOfHMetrics !== undefined) lines.push(`- **Number of HMetrics**: ${metrics.numberOfHMetrics}`);
  } else if (table.tag === "OS/2") {
    lines.push("", "## OS/2 Metrics", "");
    if (info.metadata.weight !== undefined) lines.push(`- **Weight Class**: ${info.metadata.weight}`);
    if (metrics.typoAscender !== undefined) lines.push(`- **Typo Ascender**: ${metrics.typoAscender}`);
    if (metrics.typoDescender !== undefined) lines.push(`- **Typo Descender**: ${metrics.typoDescender}`);
    if (metrics.typoLineGap !== undefined) lines.push(`- **Typo Line Gap**: ${metrics.typoLineGap}`);
    if (metrics.unicodeRanges.length > 0) {
      lines.push("", "### Unicode Ranges", "", ...metrics.unicodeRanges.map((range) => `- ${range}`));
    }
  }
  return lines;
}

function readFilteredLines(lines: readonly string[], params: ReadParams, maxBytes: number): ReadResult {
  const needle = params.filter?.trim().toLowerCase();
  const filtered = needle ? lines.filter((line) => line.toLowerCase().includes(needle)) : lines;
  const page = paginateLines(filtered, params.cursor, maxBytes, PLUGIN_ID);
  return {
    content: page.content,
    contentType: "markdown",
    ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    truncated: page.truncated,
    ...(needle ? { filterApplied: true } : {}),
  };
}

const fontExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const parsed = await loadFont(context);
    const { directory, info, metrics } = parsed;
    const targets: TargetEntry[] = [
      { id: "overview", title: "Font Overview", kind: "summary" },
      { id: "tables", title: "Table Directory", kind: "table", size: directory.tables.length },
      ...(metrics.unicodeRanges.length > 0
        ? [{ id: "unicode-ranges", title: "Unicode Ranges", kind: "table", size: metrics.unicodeRanges.length }]
        : []),
      ...directory.tables.map((table) => ({
        id: `table:${encodeURIComponent(table.tag)}`,
        title: table.tag,
        kind: "font-table",
        size: table.origLength,
      })),
    ];

    return {
      metadata: {
        container: directory.container,
        sizeBytes: context.source.size,
        tableCount: directory.tables.length,
        family: info.metadata.family ?? null,
        subfamily: info.metadata.subfamily ?? null,
        fullName: info.metadata.fullName ?? null,
        version: info.metadata.version ?? null,
        unitsPerEm: info.metadata.unitsPerEm ?? null,
        glyphs: info.metadata.glyphs ?? null,
        weight: info.metadata.weight ?? null,
        italic: info.metadata.italic ?? null,
        ascender: metrics.ascender ?? null,
        descender: metrics.descender ?? null,
        lineGap: metrics.lineGap ?? null,
        unicodeRangeCount: metrics.unicodeRanges.length,
      },
      targets,
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const parsed = await loadFont(context);
    const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
    const target = params.target ?? "overview";

    if (target === "overview") {
      return readFilteredLines(buildOverviewLines(context.source.name, parsed), params, maxBytes);
    }

    if (target === "tables") {
      const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
      if (start > parsed.directory.tables.length) {
        throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
      }
      const needle = params.filter?.trim().toLowerCase();
      function* rows() {
        for (let i = start; i < parsed.directory.tables.length; i += 1) {
          const t = parsed.directory.tables[i];
          const row = [t.tag, `0x${t.offset.toString(16)}`, String(t.length), String(t.origLength)];
          yield needle && !row.some((cell) => cell.toLowerCase().includes(needle)) ? null : row;
        }
      }
      const result = renderMarkdownTablePage({
        columns: ["Tag", "Offset", "Stored Bytes", "Uncompressed Bytes"],
        rows: rows(),
        start,
        maxBytes,
        cursorPrefix: "row:",
      });
      return { ...result, ...(needle ? { filterApplied: true } : {}) };
    }

    if (target === "unicode-ranges") {
      if (parsed.metrics.unicodeRanges.length === 0) {
        throw new AgentError("target-not-found", "No OS/2 Unicode ranges available for this font.", { pluginId: PLUGIN_ID });
      }
      const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
      if (start > parsed.metrics.unicodeRanges.length) {
        throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
      }
      const needle = params.filter?.trim().toLowerCase();
      function* rows() {
        for (let i = start; i < parsed.metrics.unicodeRanges.length; i += 1) {
          const row = [String(i + 1), parsed.metrics.unicodeRanges[i]];
          yield needle && !row[1].toLowerCase().includes(needle) ? null : row;
        }
      }
      const result = renderMarkdownTablePage({
        columns: ["#", "Unicode Range"],
        rows: rows(),
        start,
        maxBytes,
        cursorPrefix: "row:",
      });
      return { ...result, ...(needle ? { filterApplied: true } : {}) };
    }

    if (target.startsWith("table:")) {
      let tag: string;
      try {
        tag = decodeURIComponent(target.slice("table:".length));
      } catch {
        throw new AgentError("target-not-found", `Malformed font table target: "${target}".`, { pluginId: PLUGIN_ID });
      }
      const table = parsed.directory.tables.find((item) => item.tag === tag || item.tag.trim() === tag);
      if (!table) {
        throw new AgentError("target-not-found", `Font table not found: "${target}".`, { pluginId: PLUGIN_ID });
      }
      return readFilteredLines(buildTableDetailLines(table, parsed), params, maxBytes);
    }

    throw new AgentError("target-not-found", `Font target not found: "${target}".`, { pluginId: PLUGIN_ID });
  },
};

export default fontExtractor;

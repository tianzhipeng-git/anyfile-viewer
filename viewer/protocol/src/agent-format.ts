import { AgentError, HARD_READ_MAX_BYTES, type ReadParams, type ReadResult, type RgbaImage } from "./agent";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

const byteLength = (text: string) => encoder.encode(text).byteLength;

/** Truncates `text` to at most `maxBytes` UTF-8 bytes without splitting a code point. */
export function truncateUtf8(text: string, maxBytes: number): { readonly text: string; readonly truncated: boolean } {
  const bytes = encoder.encode(text);
  if (bytes.byteLength <= maxBytes) return { text, truncated: false };
  let cut = Math.max(0, maxBytes);
  while (cut > 0 && (bytes[cut] & 0xc0) === 0x80) cut -= 1;
  return { text: decoder.decode(bytes.subarray(0, cut)), truncated: true };
}

export function escapeMarkdownCell(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (value instanceof Uint8Array) return `<binary ${value.byteLength} bytes>`;
  return String(value).replaceAll("|", "\\|").replace(/\r?\n/g, " ");
}

/** Parses a `<prefix><non-negative integer>` cursor; a missing cursor means position 0. */
export function parsePositionCursor(cursor: string | undefined, prefix: string, pluginId?: string): number {
  if (!cursor) return 0;
  if (!cursor.startsWith(prefix)) {
    throw new AgentError("target-not-found", `Invalid pagination cursor: "${cursor}".`, { pluginId });
  }
  const rest = cursor.slice(prefix.length);
  if (!/^\d+$/.test(rest)) {
    throw new AgentError("target-not-found", `Invalid pagination cursor: "${cursor}".`, { pluginId });
  }
  const value = Number(rest);
  if (!Number.isSafeInteger(value)) {
    throw new AgentError("target-not-found", `Invalid pagination cursor: "${cursor}".`, { pluginId });
  }
  return value;
}

/** Pages a long text by UTF-8 byte offset (`offset:<n>` cursors). */
export function paginateText(
  text: string,
  cursor: string | undefined,
  maxBytes: number,
  contentType: ReadResult["contentType"] = "markdown",
  pluginId?: string,
): ReadResult {
  const limit = Math.max(0, Math.min(maxBytes, HARD_READ_MAX_BYTES));
  const bytes = encoder.encode(text);
  const offset = parsePositionCursor(cursor, "offset:", pluginId);
  if (offset > bytes.byteLength) {
    throw new AgentError("target-not-found", `Cursor offset ${offset} is out of range.`, { pluginId });
  }
  let cut = Math.min(offset + limit, bytes.byteLength);
  while (cut > offset && cut < bytes.byteLength && (bytes[cut] & 0xc0) === 0x80) cut -= 1;
  const truncated = cut < bytes.byteLength;
  return {
    content: decoder.decode(bytes.subarray(offset, cut)),
    contentType,
    truncated,
    ...(truncated && cut > offset ? { nextCursor: `offset:${cut}` } : {}),
  };
}

/** Pages whole lines by UTF-8 budget (`line:<n>` cursors); an over-long line is cut, never stalls. */
export function paginateLines(
  lines: readonly string[],
  cursor: string | undefined,
  maxBytes: number,
  pluginId?: string,
): { readonly content: string; readonly nextCursor?: string; readonly truncated: boolean } {
  const limit = Math.max(0, Math.min(maxBytes, HARD_READ_MAX_BYTES));
  const start = parsePositionCursor(cursor, "line:", pluginId);
  if (start > lines.length) {
    throw new AgentError("target-not-found", `Cursor line ${start} is out of range.`, { pluginId });
  }
  const selected: string[] = [];
  let used = 0;
  let index = start;
  let cut = false;
  while (index < lines.length) {
    const lineBytes = byteLength(lines[index]) + (selected.length > 0 ? 1 : 0);
    if (used + lineBytes > limit) {
      if (selected.length === 0) {
        selected.push(truncateUtf8(lines[index], limit).text);
        index += 1;
        cut = true;
      }
      break;
    }
    selected.push(lines[index]);
    used += lineBytes;
    index += 1;
  }
  const hasMore = index < lines.length;
  return {
    content: selected.join("\n"),
    truncated: hasMore || cut,
    ...(hasMore ? { nextCursor: `line:${index}` } : {}),
  };
}

/** Filters lines by `params.filter` (case-insensitive substring) and pages them by UTF-8 budget. */
export function readFilteredLines(
  lines: readonly string[],
  params: ReadParams,
  pluginId?: string,
  contentType: ReadResult["contentType"] = "markdown",
): ReadResult {
  const needle = params.filter?.trim().toLowerCase();
  const filtered = needle ? lines.filter((line) => line.toLowerCase().includes(needle)) : lines;
  const page = paginateLines(filtered, params.cursor, params.maxBytes, pluginId);
  return {
    content: page.content,
    contentType,
    truncated: page.truncated,
    ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    ...(needle ? { filterApplied: true } : {}),
  };
}

export interface MarkdownTablePageOptions {
  readonly columns: readonly string[];
  /**
   * Source rows starting at `start`, in source order. Yield `null` for a row the filter rejected:
   * it still advances the cursor so pages never repeat or skip source rows.
   */
  readonly rows: Iterable<readonly unknown[] | null>;
  readonly start: number;
  readonly maxBytes: number;
  /** Cursor prefix, e.g. `"row:"`. */
  readonly cursorPrefix: string;
  /** Called after `rows` is exhausted: whether the source holds rows beyond what was yielded. */
  readonly hasMoreAfter?: () => boolean;
}

/**
 * Renders as many source rows as fit in `maxBytes` as a Markdown table. The cursor always counts
 * source rows (filtered or not); a single row wider than the budget is cut rather than stalling.
 */
export function renderMarkdownTablePage(options: MarkdownTablePageOptions): ReadResult {
  const { columns, start, cursorPrefix } = options;
  const limit = Math.max(0, Math.min(options.maxBytes, HARD_READ_MAX_BYTES));
  const header = `| ${columns.map(escapeMarkdownCell).join(" | ")} |\n| ${columns.map(() => "---").join(" | ")} |`;
  const lines = [header];
  let used = byteLength(header);
  let position = start;
  let included = 0;
  let stoppedEarly = false;

  if (used > limit) {
    return { content: truncateUtf8(header, limit).text, contentType: "markdown", truncated: true };
  }

  for (const row of options.rows) {
    if (row === null) {
      position += 1;
      continue;
    }
    const line = `| ${row.map(escapeMarkdownCell).join(" | ")} |`;
    const lineBytes = byteLength(line) + 1;
    if (used + lineBytes > limit) {
      const room = limit - used - 1;
      if (included === 0 && room > 0) {
        lines.push(truncateUtf8(line, room).text);
        position += 1;
      }
      stoppedEarly = true;
      break;
    }
    lines.push(line);
    used += lineBytes;
    included += 1;
    position += 1;
  }

  const hasMore = stoppedEarly || Boolean(options.hasMoreAfter?.());
  return {
    content: lines.join("\n"),
    contentType: "markdown",
    truncated: hasMore,
    ...(hasMore && position > start ? { nextCursor: `${cursorPrefix}${position}` } : {}),
  };
}

/** Filters table rows by `params.filter` (case-insensitive cell substring) and renders a budgeted Markdown page. */
export function readFilteredTable(
  columns: readonly string[],
  allRows: readonly (readonly unknown[])[],
  params: ReadParams,
  pluginId?: string,
  cursorPrefix = "row:",
): ReadResult {
  const start = parsePositionCursor(params.cursor, cursorPrefix, pluginId);
  if (start > allRows.length) {
    throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId });
  }
  const needle = params.filter?.trim().toLowerCase();
  function* rows(): Iterable<readonly unknown[] | null> {
    for (let index = start; index < allRows.length; index += 1) {
      const row = allRows[index]!;
      yield needle && !row.some((cell) => String(cell ?? "").toLowerCase().includes(needle)) ? null : row;
    }
  }
  const result = renderMarkdownTablePage({
    columns,
    rows: rows(),
    start,
    maxBytes: params.maxBytes,
    cursorPrefix,
  });
  return {
    ...result,
    ...(needle ? { filterApplied: true } : {}),
  };
}

/** A page- or chapter-oriented text document (OFD, XPS, PDF, EPUB...) exposed through `<prefix>:<n>` targets. */
export interface PagedTextDocument {
  readonly pageCount: number;
  /** Target prefix; defaults to `page` (`page:1`, `page:2`...). E-books use `chapter`. */
  readonly targetPrefix?: string;
  /** Markdown preamble for whole-document reads (title, document properties). */
  header(): Promise<string> | string;
  /** Markdown for one zero-based page. */
  page(index: number): Promise<string>;
}

/** `# title` followed by `- **name**: value` bullets; whitespace in values is collapsed. */
export function markdownDocumentHeader(title: string, fields: Readonly<Record<string, string>>): string {
  const bullets = Object.entries(fields).map(([name, value]) => `- **${name}**: ${value.replace(/\s+/g, " ")}`);
  return [`# ${title}`, "", ...bullets].join("\n").trim();
}

/** Parses a `<prefix>:<n>` (default `page:<n>`) target into a zero-based index. */
export function parsePageTarget(target: string, pageCount: number, pluginId?: string, prefix = "page"): number {
  const match = target.startsWith(`${prefix}:`) ? /^([1-9]\d*)$/.exec(target.slice(prefix.length + 1)) : null;
  const index = Number(match?.[1] ?? 0) - 1;
  if (index < 0 || index >= pageCount) throw new AgentError("target-not-found", `Target not found: "${target}".`, { pluginId });
  return index;
}

/**
 * Reads one `<prefix>:<n>` target, or the whole document when no target is given. Unfiltered whole-document
 * reads render pages only until the `offset:` window is covered; `filter` keeps matching lines (`line:` cursors).
 */
export async function readPagedTextDocument(document: PagedTextDocument, params: ReadParams, pluginId?: string): Promise<ReadResult> {
  const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
  const needle = params.filter?.trim().toLowerCase();
  let text: string;
  if (params.target !== undefined) {
    text = await document.page(parsePageTarget(params.target, document.pageCount, pluginId, document.targetPrefix));
  } else {
    const need = needle ? Infinity : parsePositionCursor(params.cursor, "offset:", pluginId) + maxBytes;
    const parts = [await document.header()];
    let bytes = byteLength(parts[0]!);
    for (let index = 0; index < document.pageCount && bytes <= need; index += 1) {
      const page = await document.page(index);
      parts.push(page);
      bytes += byteLength(page) + 2;
    }
    text = parts.join("\n\n");
  }
  if (!needle) return paginateText(text, params.cursor, maxBytes, "markdown", pluginId);
  const lines = text.split("\n").filter((line) => line.toLowerCase().includes(needle));
  return { contentType: "markdown", ...paginateLines(lines, params.cursor, maxBytes, pluginId), filterApplied: true };
}

/** Box-filters an RGBA8 buffer so neither side exceeds `maxDimension` (Agent `renderImage`). */
export function downscaleRgba(image: RgbaImage, maxDimension: number, pluginId?: string): RgbaImage {
  if (!Number.isFinite(maxDimension) || maxDimension < 1) {
    throw new AgentError("invalid-argument", `maxDimension must be a positive number, received ${maxDimension}.`, { pluginId });
  }
  const bound = Math.floor(maxDimension);
  const { width, height, data } = image;
  if (width <= bound && height <= bound) return image;
  const scale = bound / Math.max(width, height);
  const outWidth = Math.max(1, Math.min(bound, Math.round(width * scale)));
  const outHeight = Math.max(1, Math.min(bound, Math.round(height * scale)));
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  for (let y = 0; y < outHeight; y += 1) {
    const y0 = Math.floor((y * height) / outHeight);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / outHeight));
    for (let x = 0; x < outWidth; x += 1) {
      const x0 = Math.floor((x * width) / outWidth);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / outWidth));
      const sum = [0, 0, 0, 0];
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const i = (sy * width + sx) * 4;
          for (let c = 0; c < 4; c += 1) sum[c] += data[i + c];
        }
      }
      const count = (y1 - y0) * (x1 - x0);
      const o = (y * outWidth + x) * 4;
      for (let c = 0; c < 4; c += 1) out[o + c] = Math.round(sum[c] / count);
    }
  }
  return { width: outWidth, height: outHeight, data: out };
}

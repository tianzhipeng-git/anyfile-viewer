import {
  AgentError,
  HARD_READ_MAX_BYTES,
  ViewerError,
  abortError,
  downscaleRgba,
  escapeMarkdownCell,
  isViewerAbortError,
  markdownDocumentHeader,
  paginateLines,
  parsePositionCursor,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type RgbaImage,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import { cardValueText } from "./cards";
import { parseFitsStructure } from "./fits";
import { decodeFitsImage } from "./image";
import type { FitsDocument, FitsHdu } from "./model";
import { readTableRows } from "./table";

const PLUGIN_ID = "fits";

function mapError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  if (error instanceof ViewerError) {
    const code = error.code === "resource-limit" ? "resource-limit" : "invalid-file";
    throw new AgentError(code, error.message, { pluginId: PLUGIN_ID, cause: error });
  }
  throw new AgentError("invalid-file", error instanceof Error ? error.message : "Failed to parse FITS file.", {
    pluginId: PLUGIN_ID,
    cause: error,
  });
}

async function loadDocument(context: ExtractContext): Promise<FitsDocument> {
  if (context.signal.aborted) throw abortError();
  try {
    return await parseFitsStructure(context.file, context.signal);
  } catch (error) {
    mapError(error);
  }
}

/** Parses a `prefix:<n>` target into an HDU index, rejecting unknown indices. */
function parseHduTarget(target: string, document: FitsDocument): { prefix: string; hdu: FitsHdu } {
  const match = /^(header|image|table):(\d+)$/.exec(target);
  if (!match) throw new AgentError("target-not-found", `FITS target not found: "${target}".`, { pluginId: PLUGIN_ID });
  const hdu = document.hdus[Number(match[2])];
  if (!hdu) throw new AgentError("target-not-found", `FITS target not found: "${target}".`, { pluginId: PLUGIN_ID });
  return { prefix: match[1], hdu };
}

function summaryFields(document: FitsDocument): Record<string, string> {
  const primary = document.hdus[0]?.summary;
  const fields: Record<string, string> = {
    "File Size": `${document.fileSize} bytes`,
    "HDU Count": String(document.hdus.length),
  };
  if (primary?.bitpix) fields["Primary BITPIX"] = String(primary.bitpix);
  const images = document.hdus.filter((hdu) => hdu.image).length;
  const tables = document.hdus.filter((hdu) => hdu.table).length;
  if (images > 0) fields["Image HDUs"] = String(images);
  if (tables > 0) fields["Table HDUs"] = String(tables);
  return fields;
}

function overviewLines(document: FitsDocument): string[] {
  const lines = markdownDocumentHeader("FITS", summaryFields(document)).split("\n");
  lines.push("", "## HDUs", "", "| HDU | Type | Name | Shape | Data size | Header offset |", "| --- | --- | --- | --- | --- | --- |");
  for (const hdu of document.hdus) {
    const { summary } = hdu;
    lines.push(`| ${summary.index} | ${escapeMarkdownCell(summary.kind)} | ${escapeMarkdownCell(summary.extname ?? "")} | ${escapeMarkdownCell(summary.axes.join(" × ") || "—")} | ${summary.dataBytes} | 0x${summary.headerOffset.toString(16)} |`);
  }
  if (document.notices.length > 0) lines.push("", "## Notices", "", ...document.notices.map((notice) => `- ${notice}`));
  return lines;
}

function readLines(lines: readonly string[], params: ReadParams, maxBytes: number): ReadResult {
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

function headerLines(hdu: FitsHdu): string[] {
  const lines = markdownDocumentHeader(`HDU ${hdu.summary.index} header`, {
    Type: hdu.summary.kind,
    ...(hdu.summary.extname ? { Extension: hdu.summary.extname } : {}),
    ...(hdu.summary.extver !== undefined ? { "Extension version": String(hdu.summary.extver) } : {}),
    Shape: hdu.summary.axes.join(" × ") || "—",
    BITPIX: String(hdu.summary.bitpix),
  }).split("\n");
  lines.push("", "| Keyword | Value | Comment |", "| --- | --- | --- |");
  for (const card of hdu.header.cards) {
    if (card.keyword === "END") continue;
    lines.push(`| ${escapeMarkdownCell(card.keyword || "(blank)")} | ${escapeMarkdownCell(cardValueText(card))} | ${escapeMarkdownCell(card.comment ?? "")} |`);
  }
  return lines;
}

function formatStat(value: number): string {
  return Number.isFinite(value) ? Number(value.toPrecision(6)).toString() : "—";
}

async function imageLines(context: ExtractContext, hdu: FitsHdu): Promise<string[]> {
  const image = await decodeFitsImage(context.file, context.signal, hdu);
  const info = hdu.image!;
  const fields: Record<string, string> = {
    Shape: `${info.width} × ${info.height}`,
    BITPIX: String(info.bitpix),
    Minimum: formatStat(image.min),
    Maximum: formatStat(image.max),
    Mean: formatStat(image.mean),
    BSCALE: String(info.bscale),
    BZERO: String(info.bzero),
  };
  if (image.truncated) fields["Shown"] = `${image.width} × ${image.height}`;
  const lines = markdownDocumentHeader(`HDU ${hdu.summary.index} image`, fields).split("\n");
  if (info.wcs) {
    lines.push("", "## WCS", "", ...Object.entries(wcsFields(info)).map(([key, value]) => `- **${key}**: ${value}`));
  }
  return lines;
}

function wcsFields(info: NonNullable<FitsHdu["image"]>): Record<string, string> {
  const wcs = info.wcs!;
  const fields: Record<string, string> = {};
  if (wcs.ctype1) fields["CTYPE1"] = wcs.ctype1;
  if (wcs.ctype2) fields["CTYPE2"] = wcs.ctype2;
  if (wcs.crpix1 !== undefined) fields["CRPIX"] = `${wcs.crpix1}, ${wcs.crpix2 ?? ""}`;
  if (wcs.crval1 !== undefined) fields["CRVAL"] = `${wcs.crval1}, ${wcs.crval2 ?? ""}`;
  if (wcs.cdelt1 !== undefined) fields["CDELT"] = `${wcs.cdelt1}, ${wcs.cdelt2 ?? ""}`;
  if (wcs.cunit1) fields["CUNIT"] = wcs.cunit1;
  if (wcs.radesys) fields["RADESYS"] = wcs.radesys;
  if (wcs.equinox !== undefined) fields["EQUINOX"] = String(wcs.equinox);
  return fields;
}

async function readTable(
  hdu: FitsHdu,
  context: ExtractContext,
  params: ReadParams,
  maxBytes: number,
): Promise<ReadResult> {
  const table = hdu.table!;
  const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
  if (start > table.rowCount) {
    throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
  }
  const needle = params.filter?.trim().toLowerCase();
  const columns = ["#", ...table.columns.map((column) => column.name)];
  const header = `| ${columns.map(escapeMarkdownCell).join(" | ")} |\n| ${columns.map(() => "---").join(" | ")} |`;
  const limit = Math.max(0, Math.min(maxBytes, HARD_READ_MAX_BYTES));
  const byteLength = (text: string) => new TextEncoder().encode(text).byteLength;
  let used = byteLength(header);
  if (used > limit) return { content: "", contentType: "markdown", truncated: true };
  const lines = [header];
  let position = start;
  let stoppedEarly = false;
  const CHUNK = 200;
  while (position < table.rowCount && !stoppedEarly) {
    const chunk = await readTableRows(context.file, context.signal, hdu, position, Math.min(CHUNK, table.rowCount - position));
    if (chunk.length === 0) break;
    for (const row of chunk) {
      const cells = [String(row.index), ...row.cells];
      const rowNumber = row.index;
      position = rowNumber + 1;
      if (needle && !cells.some((cell) => cell.toLowerCase().includes(needle))) continue;
      const line = `| ${cells.map(escapeMarkdownCell).join(" | ")} |`;
      const lineBytes = byteLength(line) + 1;
      if (used + lineBytes > limit) {
        stoppedEarly = true;
        break;
      }
      lines.push(line);
      used += lineBytes;
    }
  }
  const hasMore = stoppedEarly || position < table.rowCount;
  return {
    content: lines.join("\n"),
    contentType: "markdown",
    truncated: hasMore,
    ...(hasMore ? { nextCursor: `row:${position}` } : {}),
    ...(needle ? { filterApplied: true } : {}),
  };
}

function buildTargets(document: FitsDocument): TargetEntry[] {
  const targets: TargetEntry[] = [{ id: "overview", title: "FITS Overview", kind: "summary" }];
  for (const hdu of document.hdus) {
    const { index } = hdu.summary;
    targets.push({ id: `header:${index}`, title: `HDU ${index} Header`, kind: "detail" });
    if (hdu.image) targets.push({ id: `image:${index}`, title: `HDU ${index} Image`, kind: "detail" });
    if (hdu.table) targets.push({ id: `table:${index}`, title: `HDU ${index} Table`, kind: "table", size: hdu.table.rowCount });
  }
  return targets;
}

async function readTarget(document: FitsDocument, context: ExtractContext, params: ReadParams, maxBytes: number): Promise<ReadResult> {
  const target = params.target ?? "overview";
  if (target === "overview") return readLines(overviewLines(document), params, maxBytes);
  const { prefix, hdu } = parseHduTarget(target, document);
  if (prefix === "header") return readLines(headerLines(hdu), params, maxBytes);
  if (prefix === "image") {
    if (!hdu.image) throw new AgentError("target-not-found", `HDU ${hdu.summary.index} has no image data.`, { pluginId: PLUGIN_ID });
    return readLines(await imageLines(context, hdu), params, maxBytes);
  }
  if (!hdu.table) throw new AgentError("target-not-found", `HDU ${hdu.summary.index} has no table data.`, { pluginId: PLUGIN_ID });
  return readTable(hdu, context, params, maxBytes);
}

const fitsExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const document = await loadDocument(context);
    const primary = document.hdus[0]?.summary;
    const metadata: Record<string, string | number | string[]> = {
      format: "FITS",
      fileSize: document.fileSize,
      hduCount: document.hdus.length,
      ...(primary?.bitpix ? { bitpix: primary.bitpix } : {}),
      ...(primary?.axes.length ? { shape: primary.axes.join(" × ") } : {}),
      images: document.hdus.filter((hdu) => hdu.image).length,
      tables: document.hdus.filter((hdu) => hdu.table).length,
    };
    if (document.notices.length > 0) metadata.notices = [...document.notices];
    return { metadata, targets: buildTargets(document) };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const document = await loadDocument(context);
    const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
    return readTarget(document, context, params, maxBytes);
  },

  async renderImage(context: ExtractContext, params: { readonly target?: string; readonly maxDimension: number }): Promise<RgbaImage> {
    if (!Number.isFinite(params.maxDimension) || params.maxDimension < 1) {
      throw new AgentError("invalid-argument", `maxDimension must be a positive number, received ${params.maxDimension}.`, { pluginId: PLUGIN_ID });
    }
    const document = await loadDocument(context);
    let hdu: FitsHdu | undefined;
    if (params.target) {
      const { prefix, hdu: resolved } = parseHduTarget(params.target, document);
      if (prefix !== "image") throw new AgentError("target-not-found", `FITS image target not found: "${params.target}".`, { pluginId: PLUGIN_ID });
      hdu = resolved;
    } else {
      hdu = document.hdus.find((candidate) => candidate.image);
    }
    if (!hdu?.image) throw new AgentError("target-not-found", "This FITS file has no image HDU.", { pluginId: PLUGIN_ID });
    const image = await decodeFitsImage(context.file, context.signal, hdu);
    return downscaleRgba({ width: image.width, height: image.height, data: image.data }, params.maxDimension, PLUGIN_ID);
  },
};

export default fitsExtractor;


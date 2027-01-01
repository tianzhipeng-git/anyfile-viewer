import { importRuntime } from "@anyfile/runtime-assets";
import {
  AgentError, abortError, createSessionExtractor, DEFAULT_READ_MAX_BYTES, escapeMarkdownCell, isViewerAbortError, paginateLines, readBlob,
  type ExtractContext, type ExtractorSession, type InspectPayload, type JsonValue, type ReadParams, type ReadResult,
  type StructuredExtractor, type TargetEntry, type VendorAssets,
} from "@anyfile/viewer-protocol";
import type {
  DwgAttdefEntity, DwgAttribEntity, DwgDatabase, DwgEntity, DwgMTextEntity, DwgTextEntity,
} from "@mlightcad/libredwg-web";
import { aciColor } from "./colors";
import { convertDrawing } from "./geometry";
import { dwgSignatures } from "./probe";
import { DWG_ARTIFACT_VERSION } from "./runtime";
import { plainCadText } from "./text";
import { INPUT_LIMIT, type DrawingData } from "./types";

const PLUGIN_ID = "cad-dwg";
const MAX_LAYER_TARGETS = 24;

const INSUNITS_NAMES: Readonly<Record<number, string>> = {
  0: "unitless", 1: "inches", 2: "feet", 3: "miles", 4: "millimeters", 5: "centimeters",
  6: "meters", 7: "kilometers", 8: "microinches", 9: "mils", 10: "yards", 11: "angstroms",
  12: "nanometers", 13: "microns", 14: "decimeters", 15: "decameters", 16: "hectometers",
  17: "gigameters", 18: "astronomical units", 19: "light years", 20: "parsecs",
  21: "US survey feet", 22: "US survey inches", 23: "US survey yards", 24: "US survey miles",
};

interface LibreDwgRuntime {
  FS: { writeFile(path: string, bytes: Uint8Array): void; unlink(path: string): void };
  dwg_read_file(path: string): { data: number; error: number };
}

interface LibreDwgLibrary {
  convertEx(pointer: number): { database: DwgDatabase; stats: { unknownEntityCount: number } };
  dwg_free(pointer: number): void;
}

interface LibreDwgSession {
  readonly runtime: LibreDwgRuntime;
  readonly library: LibreDwgLibrary;
}

export interface DwgAnalyzeMeta {
  readonly version: string;
  readonly sizeBytes: number;
  readonly unknownEntityCount: number;
  readonly parserWarnings: number;
}

export interface DwgBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly width: number;
  readonly height: number;
}

export interface DwgLayerSummary {
  readonly name: string;
  readonly visible: boolean;
  readonly color: string;
  entityCount: number;
  textCount: number;
  readonly entityTypes: Map<string, number>;
}

export interface DwgTextRecord {
  readonly layer: string;
  readonly x: number;
  readonly y: number;
  readonly text: string;
}

export interface DwgBlockRecord {
  readonly name: string;
  readonly entityCount: number;
  readonly baseX: number;
  readonly baseY: number;
}

export interface DwgAnalysis {
  readonly version: string;
  readonly units?: string;
  readonly sizeBytes: number;
  readonly layers: readonly DwgLayerSummary[];
  readonly entityTypes: readonly [string, number][];
  readonly texts: readonly DwgTextRecord[];
  readonly blocks: readonly DwgBlockRecord[];
  readonly entityCount: number;
  readonly unknownEntityCount: number;
  readonly parserWarnings: number;
  readonly bounds?: DwgBounds;
}

let cachedSessionPromise: Promise<LibreDwgSession> | undefined;

async function getLibreDwgSession(vendor: VendorAssets): Promise<LibreDwgSession> {
  if (!cachedSessionPromise) {
    cachedSessionPromise = (async () => {
      const [entryUrl] = await Promise.all([
        vendor.url(`libredwg/${DWG_ARTIFACT_VERSION}/dist/libredwg-web.js`),
        vendor.url(`libredwg/${DWG_ARTIFACT_VERSION}/wasm/libredwg-web.js`),
        vendor.bytes(`libredwg/${DWG_ARTIFACT_VERSION}/wasm/libredwg-web.wasm`),
      ]);
      const api = await importRuntime<{
        createModule(): Promise<LibreDwgRuntime>;
        LibreDwg: { createByWasmInstance(r: LibreDwgRuntime): LibreDwgLibrary };
      }>(entryUrl);
      const runtime = await api.createModule();
      const library = api.LibreDwg.createByWasmInstance(runtime);
      return { runtime, library };
    })().catch((error) => {
      cachedSessionPromise = undefined;
      throw new AgentError(
        "runtime-unavailable",
        error instanceof Error ? error.message : "Failed to initialize LibreDWG WASM runtime.",
        { pluginId: PLUGIN_ID, cause: error },
      );
    });
  }
  return cachedSessionPromise;
}

const fmtNum = (n: number): string => (Number.isFinite(n) ? Number(n.toPrecision(6)).toString() : "0");

function formatColor(entry: { color?: number; colorIndex?: number } | undefined): string {
  if (!entry) return "";
  const rgb = entry.color ?? (entry.colorIndex != null ? aciColor(entry.colorIndex) : undefined);
  return rgb != null && Number.isFinite(rgb) ? `#${(rgb & 0xffffff).toString(16).padStart(6, "0")}` : "";
}

const sortCounts = (map: ReadonlyMap<string, number>): Array<[string, number]> =>
  [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

function computeBounds(drawing: DrawingData): DwgBounds | undefined {
  let minX = Number.POSITIVE_INFINITY, minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY, maxY = Number.NEGATIVE_INFINITY;
  const [ox, oy] = drawing.origin;
  const extend = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const batch of drawing.batches) {
    for (let i = 0; i + 2 < batch.positions.length; i += 3) {
      extend(batch.positions[i] + ox, batch.positions[i + 1] + oy);
    }
  }
  for (const item of drawing.texts) extend(item.position[0] + ox, item.position[1] + oy);
  if (!Number.isFinite(minX)) return undefined;
  return { minX, minY, maxX, maxY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
}

function safeCleanText(raw: unknown): string {
  if (typeof raw !== "string" || !raw) return "";
  try {
    return plainCadText(raw.slice(0, 16_000)).replace(/\s+/g, " ").trim();
  } catch {
    return raw.slice(0, 256).trim();
  }
}

function extractRawTexts(entities: readonly DwgEntity[]): DwgTextRecord[] {
  const texts: DwgTextRecord[] = [];
  for (const entity of entities) {
    const layer = entity.layer || "0";
    if (entity.type === "TEXT") {
      const e = entity as DwgTextEntity;
      const cleaned = safeCleanText(e.text);
      if (cleaned) {
        const pt = e.startPoint ?? e.endPoint;
        texts.push({ layer, x: pt?.x ?? 0, y: pt?.y ?? 0, text: cleaned });
      }
    } else if (entity.type === "MTEXT") {
      const e = entity as DwgMTextEntity;
      const cleaned = safeCleanText(e.text);
      if (cleaned) texts.push({ layer, x: e.insertionPoint?.x ?? 0, y: e.insertionPoint?.y ?? 0, text: cleaned });
    } else if (entity.type === "ATTRIB" || entity.type === "ATTDEF") {
      const e = entity as DwgAttribEntity | DwgAttdefEntity;
      const cleaned = safeCleanText(e.text?.text ?? (e.type === "ATTDEF" ? e.tag : ""));
      if (cleaned) {
        const pt = e.text?.startPoint ?? e.text?.endPoint;
        texts.push({ layer, x: pt?.x ?? 0, y: pt?.y ?? 0, text: cleaned });
      }
    }
  }
  return texts;
}

export function analyzeDwgDatabase(database: DwgDatabase, meta: DwgAnalyzeMeta): DwgAnalysis {
  let drawing: DrawingData | undefined;
  try {
    drawing = convertDrawing(database);
  } catch {
    // Drawings with no supported visible geometry still carry valid tables, entities, and text.
  }

  const unitsCode = drawing?.units ?? database.header?.INSUNITS;
  const units = typeof unitsCode === "number" ? (INSUNITS_NAMES[unitsCode] ?? `code ${unitsCode}`) : undefined;

  const layerMap = new Map<string, DwgLayerSummary>();
  for (const entry of database.tables?.LAYER?.entries ?? []) {
    if (!entry?.name) continue;
    layerMap.set(entry.name, {
      name: entry.name,
      visible: !entry.off && !entry.frozen,
      color: formatColor(entry),
      entityCount: 0,
      textCount: 0,
      entityTypes: new Map(),
    });
  }

  const ensureLayer = (name: string): DwgLayerSummary => {
    const key = name || "0";
    let entry = layerMap.get(key);
    if (!entry) {
      entry = { name: key, visible: true, color: "", entityCount: 0, textCount: 0, entityTypes: new Map() };
      layerMap.set(key, entry);
    }
    return entry;
  };

  const blockEntries = database.tables?.BLOCK_RECORD?.entries ?? [];
  const modelBlock = blockEntries.find((b) => b.name === "*Model_Space");
  const entities: DwgEntity[] =
    Array.isArray(database.entities) && database.entities.length > 0
      ? database.entities
      : (modelBlock?.entities ?? []);

  const entityTypeCounts = new Map<string, number>();
  for (const entity of entities) {
    const type = (entity.type || "UNKNOWN").toUpperCase();
    entityTypeCounts.set(type, (entityTypeCounts.get(type) ?? 0) + 1);
    const layer = ensureLayer(entity.layer ?? "0");
    layer.entityCount += 1;
    layer.entityTypes.set(type, (layer.entityTypes.get(type) ?? 0) + 1);
  }

  const texts: DwgTextRecord[] =
    drawing && drawing.texts.length > 0
      ? drawing.texts.map((item) => ({
          layer: item.layer || "0",
          x: item.position[0] + drawing!.origin[0],
          y: item.position[1] + drawing!.origin[1],
          text: item.text.replace(/\s+/g, " ").trim(),
        }))
      : extractRawTexts(entities);

  for (const item of texts) ensureLayer(item.layer).textCount += 1;

  const blocks: DwgBlockRecord[] = blockEntries
    .filter((entry) => entry?.name)
    .map((entry) => ({
      name: entry.name,
      entityCount: Array.isArray(entry.entities) ? entry.entities.length : 0,
      baseX: Number.isFinite(entry.basePoint?.x) ? Number(entry.basePoint!.x) : 0,
      baseY: Number.isFinite(entry.basePoint?.y) ? Number(entry.basePoint!.y) : 0,
    }))
    .sort((a, b) => b.entityCount - a.entityCount || a.name.localeCompare(b.name));

  const layers = [...layerMap.values()].sort(
    (a, b) => b.entityCount - a.entityCount || a.name.localeCompare(b.name),
  );

  return {
    version: meta.version,
    units,
    sizeBytes: meta.sizeBytes,
    layers,
    entityTypes: sortCounts(entityTypeCounts),
    texts,
    blocks,
    entityCount: entities.length,
    unknownEntityCount: meta.unknownEntityCount,
    parserWarnings: meta.parserWarnings,
    bounds: drawing ? computeBounds(drawing) : undefined,
  };
}

export function buildDwgLines(analysis: DwgAnalysis, target: string): string[] {
  if (target === "summary") {
    const lines = [
      "# DWG Drawing Summary", "",
      `- **DWG Version**: ${analysis.version}`,
      ...(analysis.units ? [`- **Units**: ${analysis.units}`] : []),
      `- **File Size**: ${analysis.sizeBytes.toLocaleString("en")} bytes`,
      `- **Layers**: ${analysis.layers.length}`,
      `- **Blocks**: ${analysis.blocks.length}`,
      `- **Entities**: ${analysis.entityCount}`,
      `- **Text Annotations**: ${analysis.texts.length}`,
      ...(analysis.unknownEntityCount > 0 ? [`- **Unknown Entities**: ${analysis.unknownEntityCount}`] : []),
      ...(analysis.parserWarnings > 0 ? [`- **Parser Warnings**: ${analysis.parserWarnings}`] : []),
    ];
    if (analysis.bounds) {
      const b = analysis.bounds;
      lines.push(
        `- **Bounds (2D)**: (${fmtNum(b.minX)}, ${fmtNum(b.minY)}) to (${fmtNum(b.maxX)}, ${fmtNum(b.maxY)}) — ${fmtNum(b.width)} × ${fmtNum(b.height)}`,
      );
    }
    if (analysis.entityTypes.length > 0) {
      lines.push("", "## Entity Types", "", "| Type | Count |", "| --- | ---: |");
      for (const [type, count] of analysis.entityTypes.slice(0, 20)) {
        lines.push(`| ${escapeMarkdownCell(type)} | ${count} |`);
      }
    }
    if (analysis.layers.length > 0) {
      lines.push("", "## Layers", "", "| Layer | Visible | Entities | Texts |", "| --- | --- | ---: | ---: |");
      for (const l of analysis.layers.slice(0, 20)) {
        lines.push(`| ${escapeMarkdownCell(l.name)} | ${l.visible ? "yes" : "no"} | ${l.entityCount} | ${l.textCount} |`);
      }
    }
    return lines;
  }

  if (target === "layers") {
    const lines = ["# Layers", ""];
    if (analysis.layers.length === 0) return [...lines, "_No layers found._"];
    lines.push("| Layer | Visible | Color | Entities | Texts |", "| --- | --- | --- | ---: | ---: |");
    for (const l of analysis.layers) {
      lines.push(
        `| ${escapeMarkdownCell(l.name)} | ${l.visible ? "yes" : "no"} | ${escapeMarkdownCell(l.color || "—")} | ${l.entityCount} | ${l.textCount} |`,
      );
    }
    return lines;
  }

  if (target === "entities") {
    const lines = ["# Entity Counts", ""];
    if (analysis.entityTypes.length === 0) return [...lines, "_No entities found._"];
    lines.push("| Entity Type | Count |", "| --- | ---: |");
    for (const [type, count] of analysis.entityTypes) lines.push(`| ${escapeMarkdownCell(type)} | ${count} |`);
    return lines;
  }

  if (target === "texts") {
    const lines = ["# Text Annotations", ""];
    if (analysis.texts.length === 0) return [...lines, "_No text annotations found._"];
    lines.push("| Layer | Position (x, y) | Text |", "| --- | --- | --- |");
    for (const t of analysis.texts) {
      lines.push(`| ${escapeMarkdownCell(t.layer)} | (${fmtNum(t.x)}, ${fmtNum(t.y)}) | ${escapeMarkdownCell(t.text)} |`);
    }
    return lines;
  }

  if (target === "blocks") {
    const lines = ["# Block Definitions", ""];
    if (analysis.blocks.length === 0) return [...lines, "_No block definitions found._"];
    lines.push("| Block Name | Entities | Base Point (x, y) |", "| --- | ---: | --- |");
    for (const b of analysis.blocks) {
      lines.push(`| ${escapeMarkdownCell(b.name)} | ${b.entityCount} | (${fmtNum(b.baseX)}, ${fmtNum(b.baseY)}) |`);
    }
    return lines;
  }

  if (target.startsWith("layer:")) {
    const layerName = target.slice(6);
    const layer = analysis.layers.find((entry) => entry.name === layerName);
    if (!layer) {
      throw new AgentError("target-not-found", `DWG layer "${layerName}" not found.`, { pluginId: PLUGIN_ID });
    }
    const layerTexts = analysis.texts.filter((item) => item.layer === layerName);
    const lines = [
      `# Layer: ${layer.name}`, "",
      `- **Visible**: ${layer.visible ? "yes" : "no"}`,
      `- **Color**: ${layer.color || "—"}`,
      `- **Entities**: ${layer.entityCount}`,
      `- **Text Annotations**: ${layer.textCount}`,
    ];
    const types = sortCounts(layer.entityTypes);
    if (types.length > 0) {
      lines.push("", "## Entity Types", "", "| Type | Count |", "| --- | ---: |");
      for (const [type, count] of types) lines.push(`| ${escapeMarkdownCell(type)} | ${count} |`);
    }
    if (layerTexts.length > 0) {
      lines.push("", "## Texts", "", "| Position (x, y) | Text |", "| --- | --- |");
      for (const t of layerTexts) lines.push(`| (${fmtNum(t.x)}, ${fmtNum(t.y)}) | ${escapeMarkdownCell(t.text)} |`);
    }
    return lines;
  }

  throw new AgentError("target-not-found", `DWG target not found: "${target}".`, { pluginId: PLUGIN_ID });
}

export function readDwgAnalysis(analysis: DwgAnalysis, params: ReadParams): ReadResult {
  let lines = buildDwgLines(analysis, params.target?.trim() || "summary");
  let filterApplied: boolean | undefined;
  if (params.filter && params.filter.trim().length > 0) {
    const needle = params.filter.toLowerCase();
    lines = lines.filter((line) => line.toLowerCase().includes(needle));
    filterApplied = true;
  }
  const page = paginateLines(lines, params.cursor, params.maxBytes ?? DEFAULT_READ_MAX_BYTES, PLUGIN_ID);
  return {
    content: page.content,
    contentType: "markdown",
    ...(page.nextCursor !== undefined ? { nextCursor: page.nextCursor } : {}),
    truncated: page.truncated,
    ...(filterApplied !== undefined ? { filterApplied } : {}),
  };
}

async function loadAndAnalyzeDwg(context: ExtractContext): Promise<DwgAnalysis> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > INPUT_LIMIT) {
    throw new AgentError("resource-limit", "DWG file exceeds the 128 MiB input limit.", { pluginId: PLUGIN_ID });
  }
  if (context.source.size < 128) {
    throw new AgentError("invalid-file", "File is smaller than the minimum 128-byte DWG header.", {
      pluginId: PLUGIN_ID,
    });
  }

  const head = await readBlob(context.file.slice(0, 6), context.signal);
  if (context.signal.aborted) throw abortError();
  const version = new TextDecoder().decode(head);
  if (!dwgSignatures.has(version)) {
    throw new AgentError("invalid-file", `Unsupported or invalid DWG header signature "${version}".`, {
      pluginId: PLUGIN_ID,
    });
  }

  const bytes = await readBlob(context.file, context.signal);
  if (context.signal.aborted) throw abortError();

  const { runtime, library } = await getLibreDwgSession(context.vendor);
  if (context.signal.aborted) throw abortError();

  runtime.FS.writeFile("input.dwg", bytes);
  let parsed: { data: number; error: number };
  try {
    parsed = runtime.dwg_read_file("input.dwg");
  } finally {
    try {
      runtime.FS.unlink("input.dwg");
    } catch {
      // ignore cleanup error
    }
  }

  if (parsed.error & 8192) {
    throw new AgentError("resource-limit", "DWG file exceeds the LibreDWG memory budget.", { pluginId: PLUGIN_ID });
  }
  if (!parsed.data || parsed.error >= 128) {
    throw new AgentError("invalid-file", `LibreDWG failed to parse DWG file (error ${parsed.error}).`, {
      pluginId: PLUGIN_ID,
    });
  }

  try {
    const { database, stats } = library.convertEx(parsed.data);
    return analyzeDwgDatabase(database, {
      version,
      sizeBytes: context.source.size,
      unknownEntityCount: stats.unknownEntityCount,
      parserWarnings: parsed.error,
    });
  } finally {
    library.dwg_free(parsed.data);
  }
}

export function buildDwgInspectPayload(analysis: DwgAnalysis): InspectPayload {
  const metadata: Record<string, JsonValue> = {
    format: "dwg",
    version: analysis.version,
    ...(analysis.units ? { units: analysis.units } : {}),
    sizeBytes: analysis.sizeBytes,
    layerCount: analysis.layers.length,
    blockCount: analysis.blocks.length,
    entityCount: analysis.entityCount,
    textCount: analysis.texts.length,
    unknownEntityCount: analysis.unknownEntityCount,
    parserWarnings: analysis.parserWarnings,
    ...(analysis.bounds ? { bounds: { ...analysis.bounds } } : {}),
  };

  const targets: TargetEntry[] = [
    { id: "summary", title: "Drawing Summary", kind: "entry" },
    { id: "layers", title: "Layers", kind: "table", size: analysis.layers.length },
    { id: "entities", title: "Entity Counts", kind: "table", size: analysis.entityTypes.length },
  ];
  if (analysis.texts.length > 0) {
    targets.push({ id: "texts", title: "Text Annotations", kind: "table", size: analysis.texts.length });
  }
  if (analysis.blocks.length > 0) {
    targets.push({ id: "blocks", title: "Block Definitions", kind: "table", size: analysis.blocks.length });
  }
  for (const layer of analysis.layers.slice(0, MAX_LAYER_TARGETS)) {
    targets.push({ id: `layer:${layer.name}`, title: `Layer ${layer.name}`, kind: "layer", size: layer.entityCount });
  }

  return {
    metadata,
    targets,
    ...(analysis.layers.length > MAX_LAYER_TARGETS ? { targetsTruncated: true } : {}),
  };
}

async function openCadDwgSession(context: ExtractContext): Promise<ExtractorSession> {
  let analysis: DwgAnalysis;
  try {
    analysis = await loadAndAnalyzeDwg(context);
  } catch (error) {
    if (error instanceof AgentError || isViewerAbortError(error)) throw error;
    throw new AgentError("invalid-file", error instanceof Error ? error.message : "Failed to parse DWG.", {
      pluginId: PLUGIN_ID,
      cause: error,
    });
  }

  return {
    async inspect(signal: AbortSignal): Promise<InspectPayload> {
      if (signal.aborted) throw abortError();
      return buildDwgInspectPayload(analysis);
    },
    async read(params: ReadParams, signal: AbortSignal): Promise<ReadResult> {
      if (signal.aborted) throw abortError();
      return readDwgAnalysis(analysis, params);
    },
    dispose() {},
  };
}

const cadDwgExtractor: StructuredExtractor = createSessionExtractor(openCadDwgSession);

export default cadDwgExtractor;

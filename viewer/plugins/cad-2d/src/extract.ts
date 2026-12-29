import DxfParser from "dxf-parser";
import {
  AgentError,
  abortError,
  createSessionExtractor,
  DEFAULT_READ_MAX_BYTES,
  escapeMarkdownCell,
  isViewerAbortError,
  paginateLines,
  readBlob,
  type ExtractContext,
  type ExtractorSession,
  type InspectPayload,
  type JsonValue,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import { isBinaryDxfBytes } from "./binary-dxf";
import { CAD_INPUT_LIMIT, decodeDxfBytes } from "./read";
import { parseCadScene, type CadBounds, type CadPrimitive } from "./scene";

const PLUGIN_ID = "cad-2d";
const MAX_LAYER_TARGETS = 24;

const INSUNITS_NAMES: Readonly<Record<number, string>> = {
  0: "unitless",
  1: "inches",
  2: "feet",
  3: "miles",
  4: "millimeters",
  5: "centimeters",
  6: "meters",
  7: "kilometers",
  8: "microinches",
  9: "mils",
  10: "yards",
  11: "angstroms",
  12: "nanometers",
  13: "microns",
  14: "decimeters",
  15: "decameters",
  16: "hectometers",
  17: "gigameters",
  18: "astronomical units",
  19: "light years",
  20: "parsecs",
  21: "US survey feet",
  22: "US survey inches",
  23: "US survey yards",
  24: "US survey miles",
};

const ACI_HEX = [
  "", "#ff0000", "#ffff00", "#00ff00", "#00ffff", "#0000ff", "#ff00ff", "#ffffff", "#808080", "#c0c0c0",
];

interface DxfLayerSummary {
  readonly name: string;
  readonly visible: boolean;
  readonly color: string;
  entityCount: number;
  primitiveCount: number;
  textCount: number;
}

interface DxfTextRecord {
  readonly layer: string;
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly text: string;
}

interface DxfBlockRecord {
  readonly name: string;
  readonly entityCount: number;
  readonly baseX: number;
  readonly baseY: number;
}

interface DxfAnalysis {
  readonly encoding: "ascii" | "binary";
  readonly acadVersion?: string;
  readonly units?: string;
  readonly sizeBytes: number;
  readonly layers: readonly DxfLayerSummary[];
  readonly entityTypes: readonly [string, number][];
  readonly primitiveKinds: readonly [string, number][];
  readonly texts: readonly DxfTextRecord[];
  readonly blocks: readonly DxfBlockRecord[];
  readonly rawEntityCount: number;
  readonly primitiveCount: number;
  readonly primitives: readonly CadPrimitive[];
  readonly bounds: CadBounds;
}

function fmtNum(n: number): string {
  return Number.isFinite(n) ? Number(n.toPrecision(6)).toString() : "0";
}

function formatLayerColor(layer: { colorIndex?: number; color?: number } | undefined): string {
  if (!layer) return "";
  const idx = Number(layer.colorIndex);
  if (Number.isFinite(idx) && Math.abs(idx) >= 1 && Math.abs(idx) < ACI_HEX.length) {
    return ACI_HEX[Math.abs(idx)];
  }
  const rgb = Number(layer.color);
  if (Number.isFinite(rgb) && rgb > 0) {
    return `#${(rgb & 0xffffff).toString(16).padStart(6, "0")}`;
  }
  return Number.isFinite(idx) && idx !== 0 ? `ACI ${Math.abs(idx)}` : "";
}

function sortCounts(map: ReadonlyMap<string, number>): Array<[string, number]> {
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

async function analyzeDxf(context: ExtractContext): Promise<DxfAnalysis> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > CAD_INPUT_LIMIT) {
    throw new AgentError("resource-limit", "DXF file exceeds the 128 MiB input limit.", { pluginId: PLUGIN_ID });
  }
  if (context.source.size === 0) {
    throw new AgentError("invalid-file", "DXF file is empty.", { pluginId: PLUGIN_ID });
  }

  const bytes = await readBlob(context.file, context.signal);
  if (context.signal.aborted) throw abortError();

  const encoding: "ascii" | "binary" = isBinaryDxfBytes(bytes) ? "binary" : "ascii";
  let source: string;
  try {
    source = decodeDxfBytes(bytes);
  } catch (error) {
    if (error instanceof RangeError) {
      throw new AgentError("resource-limit", error.message, { pluginId: PLUGIN_ID, cause: error });
    }
    throw new AgentError(
      "invalid-file",
      error instanceof Error ? error.message : "File is not a valid DXF drawing.",
      { pluginId: PLUGIN_ID, cause: error },
    );
  }
  if (!/(?:^|\r?\n)\s*0\s*\r?\n\s*SECTION\b/i.test(source)) {
    throw new AgentError("invalid-file", "File is not a valid DXF drawing.", { pluginId: PLUGIN_ID });
  }

  let parsed: ReturnType<DxfParser["parseSync"]>;
  let scene: ReturnType<typeof parseCadScene>;
  try {
    parsed = new DxfParser().parseSync(source);
    scene = parseCadScene(source);
  } catch (error) {
    if (error instanceof RangeError) {
      throw new AgentError("resource-limit", error.message, { pluginId: PLUGIN_ID, cause: error });
    }
    throw new AgentError(
      "invalid-file",
      error instanceof Error ? error.message : "Failed to parse DXF file.",
      { pluginId: PLUGIN_ID, cause: error },
    );
  }
  if (!parsed || !scene) {
    throw new AgentError("invalid-file", "Failed to parse DXF drawing.", { pluginId: PLUGIN_ID });
  }

  const header = (parsed.header ?? {}) as Record<string, unknown>;
  const acadVersion = typeof header.$ACADVER === "string" && header.$ACADVER.trim() ? header.$ACADVER.trim() : undefined;
  const unitsCode = typeof header.$INSUNITS === "number" ? header.$INSUNITS : undefined;
  const units = unitsCode !== undefined ? (INSUNITS_NAMES[unitsCode] ?? `code ${unitsCode}`) : undefined;

  const layerMap = new Map<string, DxfLayerSummary>();
  const rawLayers = (parsed.tables?.layer?.layers ?? {}) as Record<
    string,
    { colorIndex?: number; color?: number; frozen?: boolean; visible?: boolean }
  >;
  for (const [name, info] of Object.entries(rawLayers)) {
    const visible = !info.frozen && info.visible !== false && (info.colorIndex ?? 1) >= 0;
    layerMap.set(name, {
      name,
      visible,
      color: formatLayerColor(info),
      entityCount: 0,
      primitiveCount: 0,
      textCount: 0,
    });
  }

  const ensureLayer = (name: string): DxfLayerSummary => {
    const key = name || "0";
    let entry = layerMap.get(key);
    if (!entry) {
      entry = { name: key, visible: true, color: "", entityCount: 0, primitiveCount: 0, textCount: 0 };
      layerMap.set(key, entry);
    }
    return entry;
  };

  const entityTypeCounts = new Map<string, number>();
  const rawEntities = (parsed.entities ?? []) as Array<{ type?: string; layer?: string }>;
  for (const entity of rawEntities) {
    const type = (entity.type || "UNKNOWN").toUpperCase();
    entityTypeCounts.set(type, (entityTypeCounts.get(type) ?? 0) + 1);
    ensureLayer(entity.layer ?? "0").entityCount += 1;
  }

  const primitiveKindCounts = new Map<string, number>();
  const texts: DxfTextRecord[] = [];
  for (const prim of scene.primitives) {
    primitiveKindCounts.set(prim.kind, (primitiveKindCounts.get(prim.kind) ?? 0) + 1);
    const layer = ensureLayer(prim.layer || "0");
    layer.primitiveCount += 1;
    if (prim.kind === "text") {
      layer.textCount += 1;
      texts.push({
        layer: layer.name,
        x: prim.position.x,
        y: prim.position.y,
        height: prim.height,
        text: prim.text,
      });
    }
  }

  const blocks: DxfBlockRecord[] = Object.entries(parsed.blocks ?? {})
    .map(([name, block]) => {
      const b = block as { entities?: unknown[]; position?: { x?: number; y?: number } } | undefined;
      return {
        name,
        entityCount: Array.isArray(b?.entities) ? b.entities.length : 0,
        baseX: Number.isFinite(b?.position?.x) ? Number(b!.position!.x) : 0,
        baseY: Number.isFinite(b?.position?.y) ? Number(b!.position!.y) : 0,
      };
    })
    .sort((a, b) => b.entityCount - a.entityCount || a.name.localeCompare(b.name));

  const layers = [...layerMap.values()].sort(
    (a, b) => (b.primitiveCount + b.entityCount) - (a.primitiveCount + a.entityCount) || a.name.localeCompare(b.name),
  );

  return {
    encoding,
    acadVersion,
    units,
    sizeBytes: context.source.size,
    layers,
    entityTypes: sortCounts(entityTypeCounts),
    primitiveKinds: sortCounts(primitiveKindCounts),
    texts,
    blocks,
    rawEntityCount: rawEntities.length,
    primitiveCount: scene.primitives.length,
    primitives: scene.primitives,
    bounds: scene.bounds,
  };
}

function buildDxfLines(analysis: DxfAnalysis, target: string): string[] {
  if (target === "summary") {
    const lines = ["# DXF Drawing Summary", ""];
    lines.push(`- **Encoding**: ${analysis.encoding === "binary" ? "Binary DXF" : "ASCII DXF"}`);
    if (analysis.acadVersion) lines.push(`- **AutoCAD Version**: ${analysis.acadVersion}`);
    if (analysis.units) lines.push(`- **Units**: ${analysis.units}`);
    lines.push(`- **File Size**: ${analysis.sizeBytes.toLocaleString("en")} bytes`);
    lines.push(`- **Layers**: ${analysis.layers.length}`);
    lines.push(`- **Blocks**: ${analysis.blocks.length}`);
    lines.push(`- **Entities (raw)**: ${analysis.rawEntityCount}`);
    lines.push(`- **Primitives (expanded)**: ${analysis.primitiveCount}`);
    lines.push(`- **Text Annotations**: ${analysis.texts.length}`);
    lines.push(
      `- **Bounds (2D)**: (${fmtNum(analysis.bounds.minX)}, ${fmtNum(analysis.bounds.minY)}) to (${fmtNum(analysis.bounds.maxX)}, ${fmtNum(analysis.bounds.maxY)}) — ${fmtNum(analysis.bounds.width)} × ${fmtNum(analysis.bounds.height)}`,
    );
    if (analysis.entityTypes.length > 0) {
      lines.push("", "## Entity Types", "", "| Type | Count |", "| --- | ---: |");
      for (const [type, count] of analysis.entityTypes.slice(0, 20)) {
        lines.push(`| ${escapeMarkdownCell(type)} | ${count} |`);
      }
    }
    if (analysis.layers.length > 0) {
      lines.push("", "## Layers", "", "| Layer | Visible | Entities | Primitives | Texts |", "| --- | --- | ---: | ---: | ---: |");
      for (const layer of analysis.layers.slice(0, 20)) {
        lines.push(
          `| ${escapeMarkdownCell(layer.name)} | ${layer.visible ? "yes" : "no"} | ${layer.entityCount} | ${layer.primitiveCount} | ${layer.textCount} |`,
        );
      }
    }
    return lines;
  }

  if (target === "layers") {
    const lines = ["# Layers", ""];
    if (analysis.layers.length === 0) {
      lines.push("_No layers found._");
      return lines;
    }
    lines.push("| Layer | Visible | Color | Entities | Primitives | Texts |");
    lines.push("| --- | --- | --- | ---: | ---: | ---: |");
    for (const layer of analysis.layers) {
      lines.push(
        `| ${escapeMarkdownCell(layer.name)} | ${layer.visible ? "yes" : "no"} | ${escapeMarkdownCell(layer.color || "—")} | ${layer.entityCount} | ${layer.primitiveCount} | ${layer.textCount} |`,
      );
    }
    return lines;
  }

  if (target === "entities") {
    const lines = ["# Entity & Primitive Counts", ""];
    lines.push("## Raw Entities", "");
    if (analysis.entityTypes.length === 0) {
      lines.push("_No entities found._");
    } else {
      lines.push("| Entity Type | Count |", "| --- | ---: |");
      for (const [type, count] of analysis.entityTypes) {
        lines.push(`| ${escapeMarkdownCell(type)} | ${count} |`);
      }
    }
    lines.push("", "## Block-Expanded Primitives", "");
    if (analysis.primitiveKinds.length === 0) {
      lines.push("_No primitives generated._");
    } else {
      lines.push("| Primitive Kind | Count |", "| --- | ---: |");
      for (const [kind, count] of analysis.primitiveKinds) {
        lines.push(`| ${escapeMarkdownCell(kind)} | ${count} |`);
      }
    }
    return lines;
  }

  if (target === "texts") {
    const lines = ["# Text Annotations", ""];
    if (analysis.texts.length === 0) {
      lines.push("_No text annotations found._");
      return lines;
    }
    lines.push("| Layer | Position (x, y) | Height | Text |");
    lines.push("| --- | --- | ---: | --- |");
    for (const item of analysis.texts) {
      lines.push(
        `| ${escapeMarkdownCell(item.layer)} | (${fmtNum(item.x)}, ${fmtNum(item.y)}) | ${fmtNum(item.height)} | ${escapeMarkdownCell(item.text)} |`,
      );
    }
    return lines;
  }

  if (target === "blocks") {
    const lines = ["# Block Definitions", ""];
    if (analysis.blocks.length === 0) {
      lines.push("_No block definitions found._");
      return lines;
    }
    lines.push("| Block Name | Entities | Base Point (x, y) |");
    lines.push("| --- | ---: | --- |");
    for (const block of analysis.blocks) {
      lines.push(
        `| ${escapeMarkdownCell(block.name)} | ${block.entityCount} | (${fmtNum(block.baseX)}, ${fmtNum(block.baseY)}) |`,
      );
    }
    return lines;
  }

  if (target.startsWith("layer:")) {
    const layerName = target.slice(6);
    const layer = analysis.layers.find((entry) => entry.name === layerName);
    if (!layer) {
      throw new AgentError("target-not-found", `DXF layer "${layerName}" not found.`, { pluginId: PLUGIN_ID });
    }
    const kindCounts = new Map<string, number>();
    for (const prim of analysis.primitives) {
      if ((prim.layer || "0") === layerName) {
        kindCounts.set(prim.kind, (kindCounts.get(prim.kind) ?? 0) + 1);
      }
    }
    const layerTexts = analysis.texts.filter((item) => item.layer === layerName);
    const lines = [
      `# Layer: ${layer.name}`,
      "",
      `- **Visible**: ${layer.visible ? "yes" : "no"}`,
      `- **Color**: ${layer.color || "—"}`,
      `- **Raw Entities**: ${layer.entityCount}`,
      `- **Expanded Primitives**: ${layer.primitiveCount}`,
      `- **Text Annotations**: ${layer.textCount}`,
    ];
    const sortedKinds = sortCounts(kindCounts);
    if (sortedKinds.length > 0) {
      lines.push("", "## Primitives", "", "| Kind | Count |", "| --- | ---: |");
      for (const [kind, count] of sortedKinds) {
        lines.push(`| ${escapeMarkdownCell(kind)} | ${count} |`);
      }
    }
    if (layerTexts.length > 0) {
      lines.push("", "## Texts", "", "| Position (x, y) | Height | Text |", "| --- | ---: | --- |");
      for (const item of layerTexts) {
        lines.push(`| (${fmtNum(item.x)}, ${fmtNum(item.y)}) | ${fmtNum(item.height)} | ${escapeMarkdownCell(item.text)} |`);
      }
    }
    return lines;
  }

  throw new AgentError("target-not-found", `DXF target not found: "${target}".`, { pluginId: PLUGIN_ID });
}

async function openCad2dSession(context: ExtractContext): Promise<ExtractorSession> {
  let analysis: DxfAnalysis;
  try {
    analysis = await analyzeDxf(context);
  } catch (error) {
    if (error instanceof AgentError || isViewerAbortError(error)) throw error;
    throw new AgentError("invalid-file", error instanceof Error ? error.message : "Failed to parse DXF.", {
      pluginId: PLUGIN_ID,
      cause: error,
    });
  }

  return {
    async inspect(signal: AbortSignal): Promise<InspectPayload> {
      if (signal.aborted) throw abortError();
      const metadata: Record<string, JsonValue> = {
        format: "dxf",
        encoding: analysis.encoding,
        ...(analysis.acadVersion ? { acadVersion: analysis.acadVersion } : {}),
        ...(analysis.units ? { units: analysis.units } : {}),
        sizeBytes: analysis.sizeBytes,
        layerCount: analysis.layers.length,
        blockCount: analysis.blocks.length,
        entityCount: analysis.rawEntityCount,
        primitiveCount: analysis.primitiveCount,
        textCount: analysis.texts.length,
        bounds: {
          minX: analysis.bounds.minX,
          minY: analysis.bounds.minY,
          maxX: analysis.bounds.maxX,
          maxY: analysis.bounds.maxY,
          width: analysis.bounds.width,
          height: analysis.bounds.height,
        },
      };

      const targets: TargetEntry[] = [
        { id: "summary", title: "Drawing Summary", kind: "entry" },
        { id: "layers", title: "Layers", kind: "table", size: analysis.layers.length },
        { id: "entities", title: "Entity & Primitive Counts", kind: "table", size: analysis.entityTypes.length },
      ];
      if (analysis.texts.length > 0) {
        targets.push({ id: "texts", title: "Text Annotations", kind: "table", size: analysis.texts.length });
      }
      if (analysis.blocks.length > 0) {
        targets.push({ id: "blocks", title: "Block Definitions", kind: "table", size: analysis.blocks.length });
      }
      for (const layer of analysis.layers.slice(0, MAX_LAYER_TARGETS)) {
        targets.push({
          id: `layer:${layer.name}`,
          title: `Layer ${layer.name}`,
          kind: "layer",
          size: layer.primitiveCount || layer.entityCount,
        });
      }

      return {
        metadata,
        targets,
        ...(analysis.layers.length > MAX_LAYER_TARGETS ? { targetsTruncated: true } : {}),
      };
    },

    async read(params: ReadParams, signal: AbortSignal): Promise<ReadResult> {
      if (signal.aborted) throw abortError();
      const target = params.target?.trim() || "summary";
      let lines = buildDxfLines(analysis, target);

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
    },

    dispose() {},
  };
}

const cad2dExtractor: StructuredExtractor = createSessionExtractor(openCad2dSession);

export default cad2dExtractor;

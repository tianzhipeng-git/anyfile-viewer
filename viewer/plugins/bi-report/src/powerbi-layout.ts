import {
  isZipFileEntry,
  openZipReader,
  readZipEntryBytes,
  type ZipFileEntry,
} from "@anyfile/viewer-zip/bounded";

import {
  MAX_BI_ENTRY_BYTES,
  type BiCalculation,
  type BiDataSource,
  type BiPage,
  type BiVisual,
} from "./types";

export type JsonObject = Record<string, unknown>;

export function asObject(value: unknown): JsonObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function asExpression(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string").join("\n").trim();
  }
  return "";
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function decodeBiText(bytes: Uint8Array): string {
  if (bytes.byteLength >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder("utf-16le").decode(bytes.subarray(2)).replace(/^\uFEFF/, "");
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder("utf-16be").decode(bytes.subarray(2)).replace(/^\uFEFF/, "");
    }
    if (bytes.byteLength % 2 === 0) {
      if (bytes[0] !== 0 && bytes[1] === 0) {
        return new TextDecoder("utf-16le").decode(bytes).replace(/^\uFEFF/, "");
      }
      if (bytes[0] === 0 && bytes[1] !== 0) {
        return new TextDecoder("utf-16be").decode(bytes).replace(/^\uFEFF/, "");
      }
    }
  }
  return new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, "");
}

export function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function extractFilterSummary(rawFilters: unknown): string[] {
  const parsed = typeof rawFilters === "string" ? tryParseJson(rawFilters) : rawFilters;
  const out: string[] = [];
  for (const item of asArray(parsed)) {
    const obj = asObject(item);
    if (!obj) continue;
    const expr = asObject(obj.expression);
    const col = asObject(expr?.Column);
    const meas = asObject(expr?.Measure);
    const prop = asString(col?.Property) || asString(meas?.Property) || asString(obj.name);
    const entity = asString(
      asObject(col?.Expression)?.SourceRef
        ? asObject(asObject(col?.Expression)?.SourceRef)?.Entity
        : asObject(asObject(meas?.Expression)?.SourceRef)?.Entity,
    );
    const label = entity && prop ? `${entity}.${prop}` : prop;
    if (label && !out.includes(label)) out.push(label);
  }
  return out;
}

function extractVisualTitle(singleVisual: JsonObject): string {
  const vcObjects = asObject(singleVisual.vcObjects);
  const titleArr = asArray(vcObjects?.title);
  for (const item of titleArr) {
    const props = asObject(asObject(item)?.properties);
    const textExpr = asObject(asObject(props?.text)?.expr);
    const literal = asString(asObject(textExpr?.Literal)?.Value);
    if (literal) return literal.replace(/^'(.*)'$/, "$1");
  }
  return "";
}

function extractVisualFields(singleVisual: JsonObject): string[] {
  const fields: string[] = [];
  const projections = asObject(singleVisual.projections);
  if (projections) {
    for (const bucket of Object.values(projections)) {
      for (const entry of asArray(bucket)) {
        const ref = asString(asObject(entry)?.queryRef);
        if (ref && !fields.includes(ref)) fields.push(ref);
      }
    }
  }
  if (fields.length === 0) {
    const proto = asObject(singleVisual.prototypeQuery);
    for (const sel of asArray(proto?.Select)) {
      const name = asString(asObject(sel)?.Name);
      if (name && !fields.includes(name)) fields.push(name);
    }
  }
  return fields;
}

export function parseReportLayout(layout: JsonObject, pages: BiPage[]): void {
  const sections = asArray(layout.sections);
  const sorted = [...sections].sort((a, b) => {
    const ao = asNumber(asObject(a)?.ordinal) ?? 0;
    const bo = asNumber(asObject(b)?.ordinal) ?? 0;
    return ao - bo;
  });

  for (let i = 0; i < sorted.length; i += 1) {
    const sec = asObject(sorted[i]);
    if (!sec) continue;
    const name = asString(sec.displayName) || asString(sec.name) || `Page ${i + 1}`;
    const visuals: BiVisual[] = [];
    for (const rawVc of asArray(sec.visualContainers)) {
      const vc = asObject(rawVc);
      if (!vc) continue;
      const cfg = asObject(typeof vc.config === "string" ? tryParseJson(vc.config) : vc.config);
      const singleVisual = asObject(cfg?.singleVisual);
      const group = asObject(cfg?.singleVisualGroup);
      if (singleVisual) {
        visuals.push({
          name: asString(cfg?.name) || `visual_${visuals.length + 1}`,
          type: asString(singleVisual.visualType) || "visual",
          title: extractVisualTitle(singleVisual),
          fields: extractVisualFields(singleVisual),
          filters: extractFilterSummary(vc.filters),
        });
      } else if (group) {
        visuals.push({
          name: asString(cfg?.name) || `group_${visuals.length + 1}`,
          type: "visualGroup",
          title: asString(group.displayName),
          fields: [],
          filters: [],
        });
      }
    }
    pages.push({
      name,
      kind: "page",
      width: asNumber(sec.width),
      height: asNumber(sec.height),
      isHidden: sec.visibility === 1,
      visuals,
      filters: extractFilterSummary(sec.filters),
      dataSources: [],
    });
  }
}

export function parseConnections(connectionsJson: JsonObject, dataSources: BiDataSource[]): void {
  for (const rawConn of asArray(connectionsJson.Connections)) {
    const conn = asObject(rawConn);
    if (!conn) continue;
    dataSources.push({
      name: asString(conn.Name) || "Live Connection",
      caption: asString(conn.PbiModelDatabaseName) || asString(conn.Name) || "Connection",
      type: asString(conn.ConnectionType) || "powerbi",
      server: "",
      database: asString(conn.PbiModelDatabaseName),
      details: asString(conn.ConnectionString),
    });
  }
  for (const rawRemote of asArray(connectionsJson.RemoteArtifacts)) {
    const remote = asObject(rawRemote);
    if (!remote) continue;
    const datasetId = asString(remote.DatasetId);
    if (datasetId) {
      dataSources.push({
        name: datasetId,
        caption: "Power BI Semantic Model",
        type: "remoteArtifact",
        server: "Power BI Service",
        database: datasetId,
        details: asString(remote.ReportId) ? `ReportId=${asString(remote.ReportId)}` : "",
      });
    }
  }
}

/**
 * Extracts `Formulas/Section1.m` from the binary MS-QDEFF `DataMashup` stream
 * (8-byte header: uint32 version + uint32 packagePartsLength, followed by a ZIP).
 */
export async function extractPowerQueryFromMashup(
  mashupBytes: Uint8Array,
  signal: AbortSignal,
): Promise<string | undefined> {
  if (mashupBytes.byteLength < 12) return undefined;
  const view = new DataView(mashupBytes.buffer, mashupBytes.byteOffset, mashupBytes.byteLength);
  const pkgLen = view.getUint32(4, true);
  if (pkgLen < 22 || 8 + pkgLen > mashupBytes.byteLength) return undefined;
  const zipSlice = mashupBytes.subarray(8, 8 + pkgLen);
  if (zipSlice[0] !== 0x50 || zipSlice[1] !== 0x4b) return undefined;
  const blob = new Blob([zipSlice.slice()]);
  let reader;
  try {
    reader = await openZipReader(blob, signal, { checkEocd: true });
    const entries = await reader.getEntries();
    const formulaEntry = entries.find(
      (entry): entry is ZipFileEntry =>
        isZipFileEntry(entry) && entry.filename.toLowerCase() === "formulas/section1.m",
    );
    if (!formulaEntry) return undefined;
    const bytes = await readZipEntryBytes(formulaEntry, MAX_BI_ENTRY_BYTES, signal);
    return decodeBiText(bytes).trim() || undefined;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return undefined;
  } finally {
    await reader?.close().catch(() => {});
  }
}

export function splitSectionMQueries(sectionM: string, calculations: BiCalculation[]): void {
  const sharedPattern = /\bshared\s+(?:#"([^"]+)"|([A-Za-z_][A-Za-z0-9_.]*))\s*=/g;
  const matches = [...sectionM.matchAll(sharedPattern)];
  if (matches.length === 0) {
    calculations.push({
      name: "Section1.m",
      table: "",
      kind: "power-query",
      dataType: "M",
      format: "",
      expression: sectionM,
      folder: "DataMashup",
      description: "Power Query M script",
      isHidden: false,
    });
    return;
  }
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i]!;
    const name = (match[1] ?? match[2] ?? `Query ${i + 1}`).trim();
    const start = match.index ?? 0;
    const end =
      i + 1 < matches.length ? (matches[i + 1]!.index ?? sectionM.length) : sectionM.length;
    const body = sectionM.slice(start, end).trim().replace(/;\s*$/, "");
    calculations.push({
      name,
      table: "",
      kind: "power-query",
      dataType: "M",
      format: "",
      expression: body,
      folder: "DataMashup",
      description: "",
      isHidden: false,
    });
  }
}

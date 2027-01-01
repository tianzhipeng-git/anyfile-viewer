import { parseXmlDocument } from "@anyfile/runtime-assets/xml";
import { ViewerError, abortError, readBlob } from "@anyfile/viewer-protocol";
import {
  isZipFileEntry,
  openZipReader,
  readZipEntryBytes,
  type ZipFileEntry,
} from "@anyfile/viewer-zip/bounded";

import { decodeBiText } from "./powerbi";
import {
  EncryptedBiArchiveError,
  MAX_BI_ENTRY_BYTES,
  MAX_BI_TWB_BYTES,
  MAX_BI_ZIP_BYTES,
  MAX_BI_ZIP_ENTRIES,
  type BiCalculation,
  type BiColumn,
  type BiDataSource,
  type BiFormat,
  type BiPackageEntry,
  type BiPage,
  type BiRelationship,
  type BiReportDocument,
  type BiTable,
  type BiVisual,
} from "./types";

function attr(element: Element, name: string): string {
  return element.getAttribute(name)?.trim() ?? "";
}

function directChildren(parent: Element, tagName: string): Element[] {
  const lower = tagName.toLowerCase();
  const out: Element[] = [];
  for (let i = 0; i < parent.children.length; i += 1) {
    const child = parent.children[i]!;
    if (child.tagName.toLowerCase() === lower) out.push(child);
  }
  return out;
}

function firstDirectChild(parent: Element, tagName: string): Element | undefined {
  const lower = tagName.toLowerCase();
  for (let i = 0; i < parent.children.length; i += 1) {
    const child = parent.children[i]!;
    if (child.tagName.toLowerCase() === lower) return child;
  }
  return undefined;
}

function cleanBracketName(name: string): string {
  return name.replace(/^\[|\]$/g, "").trim();
}

function parseIntAttr(element: Element, name: string): number | undefined {
  const raw = attr(element, name);
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function collectRelations(
  parent: Element,
  tables: BiTable[],
  relationships: BiRelationship[],
  customSqlList: string[],
  seenTables: Set<string>,
): void {
  const relElements = Array.from(parent.getElementsByTagName("relation"));
  for (const rel of relElements) {
    const type = attr(rel, "type").toLowerCase();
    const name = attr(rel, "name") || attr(rel, "table");
    if (type === "text") {
      const sql = rel.textContent?.trim() ?? "";
      if (sql) customSqlList.push(sql);
      if (name && !seenTables.has(name)) {
        seenTables.add(name);
        tables.push({
          name,
          description: "Custom SQL",
          isHidden: false,
          mode: "custom-sql",
          columns: [],
          measureCount: 0,
          partitions: [{ name, mode: "custom-sql", sourceType: "sql", expression: sql }],
        });
      }
    } else if (type === "table" && name && !seenTables.has(name)) {
      seenTables.add(name);
      tables.push({
        name,
        description: attr(rel, "table") && attr(rel, "table") !== name ? attr(rel, "table") : "",
        isHidden: false,
        mode: attr(rel, "connection") || "table",
        columns: [],
        measureCount: 0,
        partitions: [],
      });
    } else if (type === "join") {
      const joinType = attr(rel, "join") || "inner";
      const clause = firstDirectChild(rel, "clause");
      const expr = clause ? firstDirectChild(clause, "expression") : undefined;
      const subExprs = expr ? directChildren(expr, "expression") : [];
      if (subExprs.length >= 2) {
        const left = attr(subExprs[0]!, "op");
        const right = attr(subExprs[1]!, "op");
        const [fromTable, fromCol] = splitQualifiedField(left);
        const [toTable, toCol] = splitQualifiedField(right);
        if (fromTable || toTable) {
          relationships.push({
            fromTable: fromTable || left,
            fromColumn: fromCol,
            toTable: toTable || right,
            toColumn: toCol,
            cardinality: joinType,
            crossFilter: "join",
            isActive: true,
          });
        }
      }
    }
  }
}

function splitQualifiedField(raw: string): [string, string] {
  const parts = raw.split(".").map((part) => cleanBracketName(part));
  if (parts.length >= 2) {
    return [parts[0]!, parts.slice(1).join(".")];
  }
  return [cleanBracketName(raw), ""];
}

function parseTableauXml(
  xmlText: string,
  fileName: string,
  sizeBytes: number,
  format: Extract<BiFormat, "twb" | "twbx">,
  packageEntries: readonly BiPackageEntry[],
): BiReportDocument {
  const doc = parseXmlDocument(xmlText, "application/xml");
  const root = doc.documentElement;
  if (!root || root.tagName.toLowerCase() !== "workbook") {
    throw new ViewerError("invalid-file", "The XML file is not a valid Tableau workbook.");
  }

  const version = attr(root, "version");
  const metadata: Record<string, string> = {};
  const sourceBuild = attr(root, "source-build");
  const sourcePlatform = attr(root, "source-platform");
  if (sourceBuild) metadata.sourceBuild = sourceBuild;
  if (sourcePlatform) metadata.sourcePlatform = sourcePlatform;

  const dataSources: BiDataSource[] = [];
  const tables: BiTable[] = [];
  const calculations: BiCalculation[] = [];
  const relationships: BiRelationship[] = [];
  const pages: BiPage[] = [];
  const warnings: string[] = [];

  const datasourcesEl = firstDirectChild(root, "datasources");
  const datasourceElements = datasourcesEl ? directChildren(datasourcesEl, "datasource") : [];

  for (const ds of datasourceElements) {
    const dsName = attr(ds, "name");
    const dsCaption = attr(ds, "caption") || dsName;
    const isParametersDs = dsName === "Parameters" || attr(ds, "hasconnection") === "false";

    const customSqlList: string[] = [];
    const seenTables = new Set<string>();
    const dsTables: BiTable[] = [];

    if (!isParametersDs) {
      const connEl = firstDirectChild(ds, "connection");
      const namedConns = connEl
        ? Array.from(connEl.getElementsByTagName("named-connection"))
        : [];
      const primaryConn =
        (namedConns.length > 0 ? firstDirectChild(namedConns[0]!, "connection") : undefined) ?? connEl;

      const connClass = primaryConn ? attr(primaryConn, "class") : "";
      const server = primaryConn ? attr(primaryConn, "server") : "";
      const database = primaryConn
        ? attr(primaryConn, "dbname") || attr(primaryConn, "filename") || attr(primaryConn, "schema")
        : "";
      const detailParts: string[] = [];
      if (primaryConn) {
        const schema = attr(primaryConn, "schema");
        const port = attr(primaryConn, "port");
        const filename = attr(primaryConn, "filename");
        if (schema && schema !== database) detailParts.push(`schema=${schema}`);
        if (port) detailParts.push(`port=${port}`);
        if (filename && filename !== database) detailParts.push(`file=${filename}`);
      }
      if (connEl) {
        collectRelations(connEl, dsTables, relationships, customSqlList, seenTables);
      }

      dataSources.push({
        name: dsName || dsCaption || "DataSource",
        caption: dsCaption || dsName || "DataSource",
        type: connClass || "tableau",
        server,
        database,
        details: detailParts.join(", "),
        ...(customSqlList.length > 0 ? { customSql: customSqlList.join("\n---\n") } : {}),
      });
    }

    const dsColumns: BiColumn[] = [];
    let calcCount = 0;

    for (const col of directChildren(ds, "column")) {
      const colName = cleanBracketName(attr(col, "caption") || attr(col, "name"));
      if (!colName) continue;
      const dataType = attr(col, "datatype") || "unknown";
      const role = attr(col, "role") || undefined;
      const formatStr = attr(col, "default-format") || "";
      const isHidden = attr(col, "hidden") === "true";
      const calcEl = firstDirectChild(col, "calculation");
      const formula = calcEl ? attr(calcEl, "formula") : "";
      const isParam = isParametersDs || Boolean(attr(col, "param-domain-type"));

      if (isParam) {
        const currentValue = attr(col, "value");
        const domain = attr(col, "param-domain-type");
        calculations.push({
          name: colName,
          table: dsCaption,
          kind: "parameter",
          dataType,
          format: formatStr,
          expression: currentValue ? `${currentValue}${domain ? ` (${domain})` : ""}` : domain,
          folder: "Parameters",
          description: "",
          isHidden,
        });
      } else if (formula) {
        calcCount += 1;
        calculations.push({
          name: colName,
          table: dsCaption,
          kind: "calculated-field",
          dataType,
          format: formatStr,
          expression: formula,
          folder: "",
          description: "",
          isHidden,
        });
      } else {
        dsColumns.push({
          name: colName,
          dataType,
          role,
          format: formatStr || undefined,
          isHidden,
        });
      }
    }

    // Physical columns from <metadata-records> when not already listed
    const seenCols = new Set(dsColumns.map((c) => c.name.toLowerCase()));
    const metaRecords = Array.from(ds.getElementsByTagName("metadata-record"));
    for (const rec of metaRecords) {
      if (attr(rec, "class").toLowerCase() !== "column") continue;
      const localNameEl = firstDirectChild(rec, "local-name") ?? firstDirectChild(rec, "remote-name");
      const localTypeEl = firstDirectChild(rec, "local-type") ?? firstDirectChild(rec, "remote-type");
      const colName = cleanBracketName(localNameEl?.textContent?.trim() ?? "");
      if (!colName || seenCols.has(colName.toLowerCase())) continue;
      seenCols.add(colName.toLowerCase());
      dsColumns.push({
        name: colName,
        dataType: localTypeEl?.textContent?.trim() || "unknown",
      });
    }

    if (!isParametersDs) {
      if (dsTables.length > 0) {
        // Attach datasource columns to the first table if no per-table breakdown exists
        dsTables.forEach((tbl, idx) => {
          tables.push(
            idx === 0
              ? { ...tbl, columns: dsColumns, measureCount: calcCount }
              : tbl,
          );
        });
      } else if (dsColumns.length > 0 || calcCount > 0) {
        tables.push({
          name: dsCaption || dsName || "DataSource",
          description: "",
          isHidden: false,
          mode: "datasource",
          columns: dsColumns,
          measureCount: calcCount,
          partitions: [],
        });
      }
    }
  }

  // Worksheets
  const worksheetsEl = firstDirectChild(root, "worksheets");
  for (const ws of worksheetsEl ? directChildren(worksheetsEl, "worksheet") : []) {
    const name = attr(ws, "name") || "Worksheet";
    const tableEl = firstDirectChild(ws, "table");
    const viewEl = tableEl ? firstDirectChild(tableEl, "view") : undefined;

    const boundDataSources: string[] = [];
    const wsDsEl = viewEl ? firstDirectChild(viewEl, "datasources") : undefined;
    for (const dsRef of wsDsEl ? directChildren(wsDsEl, "datasource") : []) {
      const label = attr(dsRef, "caption") || attr(dsRef, "name");
      if (label && !boundDataSources.includes(label)) boundDataSources.push(label);
    }

    const fields: string[] = [];
    const rowsText = viewEl ? firstDirectChild(viewEl, "rows")?.textContent?.trim() ?? "" : "";
    const colsText = viewEl ? firstDirectChild(viewEl, "cols")?.textContent?.trim() ?? "" : "";
    if (colsText) fields.push(`Cols: ${colsText}`);
    if (rowsText) fields.push(`Rows: ${rowsText}`);

    const filters: string[] = [];
    for (const filterEl of viewEl ? directChildren(viewEl, "filter") : []) {
      const col = attr(filterEl, "column");
      if (col && !filters.includes(col)) filters.push(col);
    }

    const marks = Array.from(ws.getElementsByTagName("mark"))
      .map((m) => attr(m, "class"))
      .filter(Boolean);
    const markType = marks[0] || "Automatic";

    const visuals: BiVisual[] = [
      {
        name,
        type: `mark:${markType}`,
        title: name,
        fields,
        filters,
      },
    ];

    pages.push({
      name,
      kind: "worksheet",
      isHidden: false,
      visuals,
      filters,
      dataSources: boundDataSources,
    });
  }

  // Dashboards
  const dashboardsEl = firstDirectChild(root, "dashboards");
  for (const db of dashboardsEl ? directChildren(dashboardsEl, "dashboard") : []) {
    const name = attr(db, "name") || "Dashboard";
    const sizeEl = firstDirectChild(db, "size");
    const width = sizeEl ? parseIntAttr(sizeEl, "maxwidth") ?? parseIntAttr(sizeEl, "minwidth") : undefined;
    const height = sizeEl ? parseIntAttr(sizeEl, "maxheight") ?? parseIntAttr(sizeEl, "minheight") : undefined;

    const visuals: BiVisual[] = [];
    const zoneEls = Array.from(db.getElementsByTagName("zone"));
    for (const zone of zoneEls) {
      const zoneName = attr(zone, "name");
      const zoneType = attr(zone, "type-v2") || attr(zone, "type") || (zoneName ? "worksheet" : "");
      if (!zoneName && (!zoneType || zoneType === "layout-basic" || zoneType === "layout-flow")) {
        continue;
      }
      visuals.push({
        name: zoneName || attr(zone, "id") || `zone_${visuals.length + 1}`,
        type: zoneType || "zone",
        title: zoneName || zoneType,
        fields: attr(zone, "param") ? [attr(zone, "param")] : [],
        filters: [],
      });
    }

    pages.push({
      name,
      kind: "dashboard",
      width,
      height,
      isHidden: false,
      visuals,
      filters: [],
      dataSources: [],
    });
  }

  const hasExtract = packageEntries.some((e) => /\.(hyper|tde)$/i.test(e.path));
  if (hasExtract) {
    metadata.hasEmbeddedExtract = "true";
    warnings.push(
      "This .twbx package includes an embedded Tableau extract (.hyper/.tde); workbook structure, data sources, calculated fields, and dashboards are shown.",
    );
  }

  return {
    format,
    platform: "Tableau",
    fileName,
    sizeBytes,
    version,
    metadata,
    dataSources,
    tables,
    calculations,
    relationships,
    pages,
    roles: [],
    packageEntries,
    hasBinaryDataModel: false,
    warnings,
  };
}

export async function parseTableauWorkbook(
  file: Blob,
  fileName: string,
  signal: AbortSignal,
): Promise<BiReportDocument> {
  if (signal.aborted) throw abortError();
  if (file.size > MAX_BI_TWB_BYTES) {
    throw new ViewerError("resource-limit", "The Tableau workbook exceeds the 64 MiB limit.");
  }
  const bytes = await readBlob(file, signal);
  const xmlText = decodeBiText(bytes);
  return parseTableauXml(xmlText, fileName, file.size, "twb", []);
}

export async function parseTableauPackagedWorkbook(
  file: Blob,
  fileName: string,
  signal: AbortSignal,
): Promise<BiReportDocument> {
  if (signal.aborted) throw abortError();
  if (file.size > MAX_BI_ZIP_BYTES) {
    throw new ViewerError("resource-limit", "The Tableau packaged workbook exceeds the 2 GiB limit.");
  }

  let reader;
  try {
    reader = await openZipReader(file, signal, { checkEocd: true });
    const entries = await reader.getEntries();
    if (entries.length > MAX_BI_ZIP_ENTRIES) {
      throw new ViewerError("resource-limit", "The Tableau package exceeds the entry count limit.");
    }

    const packageEntries: BiPackageEntry[] = [];
    let twbEntry: ZipFileEntry | undefined;
    for (const entry of entries) {
      if (!isZipFileEntry(entry)) continue;
      if (entry.encrypted) {
        throw new EncryptedBiArchiveError("The Tableau package contains encrypted entries.");
      }
      packageEntries.push({
        path: entry.filename,
        compressedSize: entry.compressedSize,
        uncompressedSize: entry.uncompressedSize,
      });
      if (!twbEntry && entry.filename.toLowerCase().endsWith(".twb")) {
        twbEntry = entry;
      }
    }

    if (!twbEntry) {
      throw new ViewerError("invalid-file", "The .twbx archive does not contain a .twb workbook.");
    }

    const twbBytes = await readZipEntryBytes(twbEntry, MAX_BI_ENTRY_BYTES, signal);
    const xmlText = decodeBiText(twbBytes);
    return parseTableauXml(xmlText, fileName, file.size, "twbx", packageEntries);
  } finally {
    await reader?.close().catch(() => {});
  }
}

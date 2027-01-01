import { ViewerError, abortError } from "@anyfile/viewer-protocol";
import {
  isZipFileEntry,
  openZipReader,
  readZipEntryBytes,
  type ZipFileEntry,
} from "@anyfile/viewer-zip/bounded";

import {
  asArray,
  asExpression,
  asObject,
  asString,
  decodeBiText,
  extractPowerQueryFromMashup,
  parseConnections,
  parseReportLayout,
  splitSectionMQueries,
  tryParseJson,
  type JsonObject,
} from "./powerbi-layout";
import {
  EncryptedBiArchiveError,
  MAX_BI_ENTRY_BYTES,
  MAX_BI_TOTAL_METADATA_BYTES,
  MAX_BI_ZIP_BYTES,
  MAX_BI_ZIP_ENTRIES,
  type BiCalculation,
  type BiColumn,
  type BiDataSource,
  type BiFormat,
  type BiPackageEntry,
  type BiPage,
  type BiPartition,
  type BiRelationship,
  type BiReportDocument,
  type BiRole,
  type BiRoleRule,
  type BiTable,
} from "./types";

export { decodeBiText } from "./powerbi-layout";

function parseDataModelSchema(
  schema: JsonObject,
  tables: BiTable[],
  calculations: BiCalculation[],
  relationships: BiRelationship[],
  roles: BiRole[],
  dataSources: BiDataSource[],
  metadata: Record<string, string>,
): void {
  const compat = schema.compatibilityLevel;
  if (typeof compat === "number" || typeof compat === "string") {
    metadata.compatibilityLevel = String(compat);
  }
  const model = asObject(schema.model) ?? schema;
  const culture = asString(model.culture);
  if (culture) metadata.culture = culture;
  const dsVersion = asString(model.defaultPowerBIDataSourceVersion);
  if (dsVersion) metadata.dataSourceVersion = dsVersion;

  for (const rawSource of asArray(model.dataSources)) {
    const src = asObject(rawSource);
    if (!src) continue;
    const name = asString(src.name) || "DataSource";
    dataSources.push({
      name,
      caption: name,
      type: asString(src.type) || asString(src.provider) || "Power BI DataSource",
      server: asString(src.server),
      database: asString(src.database),
      details: asString(src.connectionString) || asString(src.description),
    });
  }

  for (const rawExpr of asArray(model.expressions)) {
    const expr = asObject(rawExpr);
    if (!expr) continue;
    const name = asString(expr.name);
    const body = asExpression(expr.expression);
    if (!name && !body) continue;
    calculations.push({
      name: name || "(expression)",
      table: "",
      kind: asString(expr.kind).toLowerCase() === "m" ? "power-query" : "parameter",
      dataType: asString(expr.kind) || "M",
      format: "",
      expression: body,
      folder: asString(expr.queryGroup),
      description: asString(expr.description),
      isHidden: false,
    });
  }

  for (const rawTable of asArray(model.tables)) {
    const tbl = asObject(rawTable);
    if (!tbl) continue;
    const tableName = asString(tbl.name) || "(unnamed table)";
    const columns: BiColumn[] = [];
    for (const rawCol of asArray(tbl.columns)) {
      const col = asObject(rawCol);
      if (!col) continue;
      const colName = asString(col.name);
      if (!colName) continue;
      const expression = asExpression(col.expression);
      const dataType = asString(col.dataType) || "unknown";
      const format = asString(col.formatString);
      const description = asString(col.description);
      const isHidden = col.isHidden === true;
      columns.push({
        name: colName,
        dataType,
        role: asString(col.summarizeBy) || undefined,
        format: format || undefined,
        expression: expression || undefined,
        description: description || undefined,
        isHidden,
      });
      if (expression || asString(col.type).toLowerCase() === "calculated") {
        calculations.push({
          name: colName,
          table: tableName,
          kind: "calculated-column",
          dataType,
          format,
          expression,
          folder: asString(col.displayFolder),
          description,
          isHidden,
        });
      }
    }

    const rawMeasures = asArray(tbl.measures);
    let measureCount = 0;
    for (const rawMeasure of rawMeasures) {
      const m = asObject(rawMeasure);
      if (!m) continue;
      const mName = asString(m.name);
      if (!mName) continue;
      measureCount += 1;
      calculations.push({
        name: mName,
        table: tableName,
        kind: "measure",
        dataType: "DAX",
        format: asString(m.formatString),
        expression: asExpression(m.expression),
        folder: asString(m.displayFolder),
        description: asString(m.description),
        isHidden: m.isHidden === true,
      });
    }

    const partitions: BiPartition[] = [];
    let tableMode = "";
    for (const rawPart of asArray(tbl.partitions)) {
      const part = asObject(rawPart);
      if (!part) continue;
      const mode = asString(part.mode) || "import";
      if (!tableMode) tableMode = mode;
      const source = asObject(part.source);
      const sourceType = asString(source?.type) || "m";
      const expression = asExpression(source?.expression);
      partitions.push({
        name: asString(part.name) || tableName,
        mode,
        sourceType,
        expression,
      });
      if (sourceType.toLowerCase() === "calculated" && expression) {
        calculations.push({
          name: tableName,
          table: tableName,
          kind: "calculated-table",
          dataType: "DAX",
          format: "",
          expression,
          folder: "",
          description: asString(tbl.description),
          isHidden: tbl.isHidden === true,
        });
      }
    }

    tables.push({
      name: tableName,
      description: asString(tbl.description),
      isHidden: tbl.isHidden === true,
      mode: tableMode || "import",
      columns,
      measureCount,
      partitions,
    });
  }

  for (const rawRel of asArray(model.relationships)) {
    const rel = asObject(rawRel);
    if (!rel) continue;
    const fromTable = asString(rel.fromTable);
    const toTable = asString(rel.toTable);
    if (!fromTable && !toTable) continue;
    const fromCard = asString(rel.fromCardinality) || "many";
    const toCard = asString(rel.toCardinality) || "one";
    relationships.push({
      fromTable,
      fromColumn: asString(rel.fromColumn),
      toTable,
      toColumn: asString(rel.toColumn),
      cardinality: `${fromCard}-to-${toCard}`,
      crossFilter: asString(rel.crossFilteringBehavior) || "oneDirection",
      isActive: rel.isActive !== false,
    });
  }

  for (const rawRole of asArray(model.roles)) {
    const role = asObject(rawRole);
    if (!role) continue;
    const rules: BiRoleRule[] = [];
    for (const rawPerm of asArray(role.tablePermissions)) {
      const perm = asObject(rawPerm);
      if (!perm) continue;
      const table = asString(perm.name);
      const expression = asExpression(perm.filterExpression);
      if (table || expression) rules.push({ table, expression });
    }
    roles.push({
      name: asString(role.name) || "(unnamed role)",
      permission: asString(role.modelPermission) || "read",
      rules,
    });
  }
}

export async function parsePowerBiArchive(
  file: Blob,
  fileName: string,
  format: Extract<BiFormat, "pbix" | "pbit">,
  signal: AbortSignal,
): Promise<BiReportDocument> {
  if (signal.aborted) throw abortError();
  if (file.size > MAX_BI_ZIP_BYTES) {
    throw new ViewerError("resource-limit", "The Power BI package exceeds the 2 GiB limit.");
  }

  let reader;
  try {
    reader = await openZipReader(file, signal, { checkEocd: true });
    const entries = await reader.getEntries();
    if (entries.length > MAX_BI_ZIP_ENTRIES) {
      throw new ViewerError("resource-limit", "The Power BI package exceeds the entry count limit.");
    }

    const byLowerPath = new Map<string, ZipFileEntry>();
    const packageEntries: BiPackageEntry[] = [];
    for (const entry of entries) {
      if (!isZipFileEntry(entry)) continue;
      if (entry.encrypted) {
        throw new EncryptedBiArchiveError("The Power BI package contains encrypted entries.");
      }
      byLowerPath.set(entry.filename.toLowerCase(), entry);
      packageEntries.push({
        path: entry.filename,
        compressedSize: entry.compressedSize,
        uncompressedSize: entry.uncompressedSize,
      });
    }

    const hasMarker =
      byLowerPath.has("report/layout") ||
      byLowerPath.has("datamodelschema") ||
      byLowerPath.has("datamodel") ||
      byLowerPath.has("datamashup") ||
      byLowerPath.has("connections");
    if (!hasMarker) {
      throw new ViewerError("invalid-file", "The ZIP archive is not a valid Power BI report.");
    }

    let totalReadBytes = 0;
    const readBounded = async (entry: ZipFileEntry): Promise<Uint8Array> => {
      const remaining = MAX_BI_TOTAL_METADATA_BYTES - totalReadBytes;
      if (remaining <= 0) {
        throw new ViewerError("resource-limit", "Power BI metadata exceeds the 64 MiB limit.");
      }
      const bytes = await readZipEntryBytes(
        entry,
        Math.min(MAX_BI_ENTRY_BYTES, remaining),
        signal,
      );
      totalReadBytes += bytes.byteLength;
      return bytes;
    };

    const metadata: Record<string, string> = {};
    const dataSources: BiDataSource[] = [];
    const tables: BiTable[] = [];
    const calculations: BiCalculation[] = [];
    const relationships: BiRelationship[] = [];
    const pages: BiPage[] = [];
    const roles: BiRole[] = [];
    const warnings: string[] = [];
    let version = "";

    const versionEntry = byLowerPath.get("version");
    if (versionEntry && versionEntry.uncompressedSize <= 4096) {
      version = decodeBiText(await readBounded(versionEntry)).trim();
    }

    const metaEntry = byLowerPath.get("metadata");
    if (metaEntry) {
      const metaJson = asObject(tryParseJson(decodeBiText(await readBounded(metaEntry))));
      if (metaJson) {
        const createdFrom = asString(metaJson.CreatedFrom);
        const createdRelease = asString(metaJson.CreatedFromRelease);
        if (createdFrom) metadata.createdFrom = createdFrom;
        if (createdRelease) metadata.createdFromRelease = createdRelease;
      }
    }

    const connEntry = byLowerPath.get("connections");
    if (connEntry) {
      const connJson = asObject(tryParseJson(decodeBiText(await readBounded(connEntry))));
      if (connJson) parseConnections(connJson, dataSources);
    }

    const schemaEntry = byLowerPath.get("datamodelschema");
    if (schemaEntry) {
      const schemaJson = asObject(tryParseJson(decodeBiText(await readBounded(schemaEntry))));
      if (schemaJson) {
        parseDataModelSchema(
          schemaJson,
          tables,
          calculations,
          relationships,
          roles,
          dataSources,
          metadata,
        );
      } else {
        warnings.push("DataModelSchema could not be parsed as JSON.");
      }
    }

    const layoutEntry = byLowerPath.get("report/layout");
    if (layoutEntry) {
      const layoutJson = asObject(tryParseJson(decodeBiText(await readBounded(layoutEntry))));
      if (layoutJson) {
        parseReportLayout(layoutJson, pages);
      } else {
        warnings.push("Report/Layout could not be parsed as JSON.");
      }
    }

    const mashupEntry = byLowerPath.get("datamashup");
    if (mashupEntry && mashupEntry.uncompressedSize <= MAX_BI_ENTRY_BYTES) {
      const mashupBytes = await readBounded(mashupEntry);
      const sectionM = await extractPowerQueryFromMashup(mashupBytes, signal);
      if (sectionM) {
        splitSectionMQueries(sectionM, calculations);
      }
    }

    const dataModelEntry = byLowerPath.get("datamodel");
    const hasBinaryDataModel = Boolean(dataModelEntry);
    if (dataModelEntry) {
      metadata.binaryDataModelBytes = String(dataModelEntry.uncompressedSize);
      if (!schemaEntry) {
        warnings.push(
          "This .pbix stores its semantic model in binary VertiPaq format (DataModel) without a JSON DataModelSchema; report pages, visuals, connections, and Power Query scripts are shown.",
        );
      }
    }

    return {
      format,
      platform: "Power BI",
      fileName,
      sizeBytes: file.size,
      version,
      metadata,
      dataSources,
      tables,
      calculations,
      relationships,
      pages,
      roles,
      packageEntries,
      hasBinaryDataModel,
      warnings,
    };
  } finally {
    await reader?.close().catch(() => {});
  }
}

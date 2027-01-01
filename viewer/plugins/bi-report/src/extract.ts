import {
  AgentError,
  abortError,
  createSessionExtractor,
  mapExtractorError,
  readFilteredLines,
  readFilteredTable,
  type ExtractContext,
  type ExtractedEntryFile,
  type ExtractorSession,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import { openBiPackageEntry, readBiReport } from "./load";
import { EncryptedBiArchiveError, type BiPage, type BiReportDocument, type BiTable } from "./types";

const PLUGIN_ID = "bi-report";
const MAX_TABLE_TARGETS = 50;
const MAX_PAGE_TARGETS = 50;
const MAX_ENTRY_TARGETS = 50;

function mapError(error: unknown): never {
  return mapExtractorError(error, PLUGIN_ID, {
    classify: (err) =>
      err instanceof EncryptedBiArchiveError
        ? new AgentError("encrypted-file", "The BI report package is encrypted.", {
            pluginId: PLUGIN_ID,
            cause: err,
          })
        : undefined,
    messages: {
      "resource-limit": "The BI report exceeds safety limits.",
      "invalid-file": "The file is damaged or is not a valid Power BI or Tableau report.",
    },
  });
}

function overviewLines(doc: BiReportDocument): string[] {
  const visualCount = doc.pages.reduce((sum, p) => sum + p.visuals.length, 0);
  const columnCount = doc.tables.reduce((sum, t) => sum + t.columns.length, 0);
  const lines: string[] = [
    `# ${doc.fileName}`,
    "",
    `- **Platform**: ${doc.platform}`,
    `- **Format**: .${doc.format}`,
    ...(doc.version ? [`- **Version**: ${doc.version}`] : []),
    `- **Size**: ${doc.sizeBytes} bytes`,
    `- **Data sources**: ${doc.dataSources.length}`,
    `- **Tables**: ${doc.tables.length} (${columnCount} columns)`,
    `- **Calculations**: ${doc.calculations.length}`,
    `- **Relationships**: ${doc.relationships.length}`,
    `- **Pages / Sheets**: ${doc.pages.length} (${visualCount} visuals)`,
    ...(doc.roles.length > 0 ? [`- **RLS roles**: ${doc.roles.length}`] : []),
    ...(doc.packageEntries.length > 0 ? [`- **Package entries**: ${doc.packageEntries.length}`] : []),
  ];
  for (const [k, v] of Object.entries(doc.metadata)) {
    lines.push(`- **${k}**: ${v}`);
  }
  if (doc.warnings.length > 0) {
    lines.push("", "## Warnings");
    for (const warning of doc.warnings) lines.push(`- ${warning}`);
  }
  if (doc.pages.length > 0) {
    lines.push("", "## Pages / Sheets");
    doc.pages.forEach((p, idx) => {
      lines.push(`- ${idx + 1}. ${p.name} (${p.kind}, ${p.visuals.length} visuals)`);
    });
  }
  return lines;
}

function tableDetailLines(table: BiTable): string[] {
  const lines: string[] = [
    `# Table: ${table.name}`,
    "",
    `- **Mode**: ${table.mode}`,
    `- **Hidden**: ${table.isHidden ? "yes" : "no"}`,
    `- **Columns**: ${table.columns.length}`,
    `- **Measures**: ${table.measureCount}`,
  ];
  if (table.description) lines.push(`- **Description**: ${table.description}`);
  if (table.columns.length > 0) {
    lines.push("", "## Columns", "", "| Column | Data type | Role | Format | Hidden |", "| --- | --- | --- | --- | --- |");
    for (const c of table.columns) {
      lines.push(`| ${c.name} | ${c.dataType} | ${c.role ?? ""} | ${c.format ?? ""} | ${c.isHidden ? "yes" : "no"} |`);
    }
  }
  if (table.partitions.length > 0) {
    lines.push("", "## Partitions");
    for (const p of table.partitions) {
      lines.push(`### ${p.name} (${p.mode} / ${p.sourceType})`);
      if (p.expression) lines.push("```", p.expression, "```");
    }
  }
  return lines;
}

function pageDetailLines(page: BiPage, index: number): string[] {
  const lines: string[] = [
    `# Page ${index + 1}: ${page.name} (${page.kind})`,
    "",
    ...(page.width && page.height ? [`- **Dimensions**: ${page.width} × ${page.height}`] : []),
    `- **Hidden**: ${page.isHidden ? "yes" : "no"}`,
    `- **Visuals**: ${page.visuals.length}`,
    ...(page.dataSources.length > 0 ? [`- **Data sources**: ${page.dataSources.join(", ")}`] : []),
    ...(page.filters.length > 0 ? [`- **Filters**: ${page.filters.join(", ")}`] : []),
  ];
  if (page.visuals.length > 0) {
    lines.push("", "## Visuals", "", "| Type | Title | Fields | Filters |", "| --- | --- | --- | --- |");
    for (const v of page.visuals) {
      lines.push(`| ${v.type} | ${v.title || v.name} | ${v.fields.join(", ")} | ${v.filters.join(", ")} |`);
    }
  }
  return lines;
}

function buildInspectPayload(doc: BiReportDocument): InspectPayload {
  const visualCount = doc.pages.reduce((sum, p) => sum + p.visuals.length, 0);
  const columnCount = doc.tables.reduce((sum, t) => sum + t.columns.length, 0);

  const targets: TargetEntry[] = [
    { id: "overview", title: "Overview", kind: "section" },
    { id: "datasources", title: "Data sources", kind: "table", size: doc.dataSources.length },
    { id: "tables", title: "Tables", kind: "table", size: doc.tables.length },
    { id: "calculations", title: "Calculations", kind: "table", size: doc.calculations.length },
    { id: "relationships", title: "Relationships", kind: "table", size: doc.relationships.length },
    { id: "pages", title: "Pages / Sheets", kind: "table", size: doc.pages.length },
  ];

  if (doc.roles.length > 0) {
    targets.push({ id: "roles", title: "RLS roles", kind: "table", size: doc.roles.length });
  }
  if (doc.packageEntries.length > 0) {
    targets.push({ id: "entries", title: "Package entries", kind: "table", size: doc.packageEntries.length });
  }

  let targetsTruncated = false;

  doc.tables.slice(0, MAX_TABLE_TARGETS).forEach((t, idx) => {
    targets.push({ id: `table:${idx + 1}`, title: t.name, kind: "table", size: t.columns.length });
  });
  if (doc.tables.length > MAX_TABLE_TARGETS) targetsTruncated = true;

  doc.pages.slice(0, MAX_PAGE_TARGETS).forEach((p, idx) => {
    targets.push({ id: `page:${idx + 1}`, title: p.name, kind: p.kind, size: p.visuals.length });
  });
  if (doc.pages.length > MAX_PAGE_TARGETS) targetsTruncated = true;

  doc.packageEntries.slice(0, MAX_ENTRY_TARGETS).forEach((e) => {
    targets.push({ id: `entry:${e.path}`, title: e.path, kind: "entry", size: e.uncompressedSize });
  });
  if (doc.packageEntries.length > MAX_ENTRY_TARGETS) targetsTruncated = true;

  return {
    metadata: {
      format: doc.format,
      platform: doc.platform,
      version: doc.version,
      sizeBytes: doc.sizeBytes,
      dataSourceCount: doc.dataSources.length,
      tableCount: doc.tables.length,
      columnCount,
      calculationCount: doc.calculations.length,
      relationshipCount: doc.relationships.length,
      pageCount: doc.pages.length,
      visualCount,
      roleCount: doc.roles.length,
      packageEntryCount: doc.packageEntries.length,
      hasBinaryDataModel: doc.hasBinaryDataModel,
      warningCount: doc.warnings.length,
      ...doc.metadata,
    },
    targets,
    ...(targetsTruncated ? { targetsTruncated: true } : {}),
  };
}

function readTarget(doc: BiReportDocument, params: ReadParams): ReadResult {
  const target = params.target ?? "overview";

  if (target === "overview") {
    return readFilteredLines(overviewLines(doc), params, PLUGIN_ID);
  }
  if (target === "datasources") {
    return readFilteredTable(
      ["Name", "Caption", "Type", "Server", "Database", "Details"],
      doc.dataSources.map((ds) => [
        ds.name,
        ds.caption,
        ds.type,
        ds.server,
        ds.database,
        ds.customSql ? `${ds.details ? `${ds.details} | ` : ""}SQL: ${ds.customSql}` : ds.details,
      ]),
      params,
      PLUGIN_ID,
    );
  }
  if (target === "tables") {
    return readFilteredTable(
      ["#", "Table", "Mode", "Columns", "Measures", "Hidden", "Description"],
      doc.tables.map((t, i) => [
        String(i + 1),
        t.name,
        t.mode,
        String(t.columns.length),
        String(t.measureCount),
        t.isHidden ? "yes" : "no",
        t.description,
      ]),
      params,
      PLUGIN_ID,
    );
  }
  if (target === "calculations") {
    return readFilteredTable(
      ["Name", "Table", "Kind", "DataType", "Format", "Expression"],
      doc.calculations.map((c) => [c.name, c.table, c.kind, c.dataType, c.format, c.expression]),
      params,
      PLUGIN_ID,
    );
  }
  if (target === "relationships") {
    return readFilteredTable(
      ["From", "To", "Cardinality", "CrossFilter", "Active"],
      doc.relationships.map((r) => [
        r.fromColumn ? `${r.fromTable}.${r.fromColumn}` : r.fromTable,
        r.toColumn ? `${r.toTable}.${r.toColumn}` : r.toTable,
        r.cardinality,
        r.crossFilter,
        r.isActive ? "yes" : "no",
      ]),
      params,
      PLUGIN_ID,
    );
  }
  if (target === "pages") {
    return readFilteredTable(
      ["#", "Name", "Kind", "Dimensions", "Visuals", "Hidden", "Filters"],
      doc.pages.map((p, i) => [
        String(i + 1),
        p.name,
        p.kind,
        p.width && p.height ? `${p.width}x${p.height}` : "",
        String(p.visuals.length),
        p.isHidden ? "yes" : "no",
        p.filters.join(", "),
      ]),
      params,
      PLUGIN_ID,
    );
  }
  if (target === "roles") {
    return readFilteredTable(
      ["Role", "Permission", "Rules"],
      doc.roles.map((r) => [
        r.name,
        r.permission,
        r.rules.map((rule) => `${rule.table}: ${rule.expression}`).join(" | "),
      ]),
      params,
      PLUGIN_ID,
    );
  }
  if (target === "entries") {
    return readFilteredTable(
      ["Path", "CompressedBytes", "UncompressedBytes"],
      doc.packageEntries.map((e) => [e.path, String(e.compressedSize), String(e.uncompressedSize)]),
      params,
      PLUGIN_ID,
    );
  }

  const tableMatch = /^table:([1-9]\d*)$/.exec(target);
  if (tableMatch) {
    const idx = Number(tableMatch[1]) - 1;
    const tbl = doc.tables[idx];
    if (!tbl) {
      throw new AgentError("target-not-found", `Table target not found: "${target}".`, { pluginId: PLUGIN_ID });
    }
    return readFilteredLines(tableDetailLines(tbl), params, PLUGIN_ID);
  }

  const pageMatch = /^page:([1-9]\d*)$/.exec(target);
  if (pageMatch) {
    const idx = Number(pageMatch[1]) - 1;
    const pg = doc.pages[idx];
    if (!pg) {
      throw new AgentError("target-not-found", `Page target not found: "${target}".`, { pluginId: PLUGIN_ID });
    }
    return readFilteredLines(pageDetailLines(pg, idx), params, PLUGIN_ID);
  }

  if (target.startsWith("entry:")) {
    const path = target.slice("entry:".length);
    const entry = doc.packageEntries.find((e) => e.path === path);
    if (!entry) {
      throw new AgentError("target-not-found", `Package entry not found: "${target}".`, { pluginId: PLUGIN_ID });
    }
    return readFilteredLines(
      [
        `# Entry: ${entry.path}`,
        "",
        `- **Compressed**: ${entry.compressedSize} bytes`,
        `- **Uncompressed**: ${entry.uncompressedSize} bytes`,
        "- Use `openEntry` (`anyfile --entry`) to inspect this embedded file.",
      ],
      params,
      PLUGIN_ID,
    );
  }

  throw new AgentError("target-not-found", `Unknown target: "${target}".`, { pluginId: PLUGIN_ID });
}

async function openSession(context: ExtractContext): Promise<ExtractorSession> {
  if (context.signal.aborted) throw abortError();
  let doc: BiReportDocument;
  try {
    doc = await readBiReport(context.file, context.file.name, context.signal);
  } catch (error) {
    return mapError(error);
  }

  return {
    async inspect(signal) {
      if (signal.aborted) throw abortError();
      return buildInspectPayload(doc);
    },
    async read(params, signal) {
      if (signal.aborted) throw abortError();
      return readTarget(doc, params);
    },
    async openEntry(params, signal): Promise<ExtractedEntryFile> {
      if (signal.aborted) throw abortError();
      try {
        const { bytes, path } = await openBiPackageEntry(
          context.file,
          context.file.name,
          params.entry,
          params.maxBytes,
          signal,
        );
        return { name: path, bytes };
      } catch (error) {
        if (error instanceof AgentError) throw error;
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes("not found")) {
          throw new AgentError("target-not-found", msg, { pluginId: PLUGIN_ID, cause: error });
        }
        return mapError(error);
      }
    },
    async dispose() {
      // Parsed in-memory document has no external handles to release.
    },
  };
}

const biReportExtractor: StructuredExtractor = createSessionExtractor(openSession, {
  openEntry: true,
});

export default biReportExtractor;

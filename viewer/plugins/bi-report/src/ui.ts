import { interpolate, selectMessages, type Locale } from "@anyfile/viewer-protocol";
import {
  createBadge,
  createDataTable,
  createFilterInput,
  createInspectorShell,
  createKeyValueList,
  createNotice,
  createSection,
  createTabBar,
  el,
  formatBytes,
  type KeyValueItem,
} from "@anyfile/viewer-ui";

import type { BiCalculation, BiReportDocument } from "./types";

const MAX_RENDERED_TABLES = 60;
const MAX_RENDERED_COLUMNS = 1_000;
const MAX_RENDERED_CALCS = 1_000;
const MAX_RENDERED_PAGES = 60;
const MAX_RENDERED_ENTRIES = 500;

type TabId = "overview" | "model" | "calculations" | "pages" | "package";

const extraStyles = `
  .anyfile-bi-viewer__toolbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  .anyfile-bi-viewer__panel { display: flex; flex-direction: column; gap: 14px; }
  .anyfile-bi-viewer__formula { font-family: var(--viewer-font-mono); white-space: pre-wrap; word-break: break-word; font-size: 12px; }
  .anyfile-bi-viewer__page-meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
`;

export function createBiReportView(doc: BiReportDocument, locale: Locale) {
  const copy = selectMessages(locale, {
    en: {
      subtitle: "{platform} report ({format}) · read-only",
      tabOverview: "Overview",
      tabModel: "Data Model ({count})",
      tabCalculations: "Calculations ({count})",
      tabPages: "Pages & Visuals ({count})",
      tabPackage: "Package ({count})",
      platform: "Platform",
      format: "Format",
      version: "Version",
      fileSize: "File size",
      dataSources: "Data sources",
      tables: "Tables",
      calculations: "Calculations",
      relationships: "Relationships",
      pages: "Pages / Sheets",
      visuals: "Visuals",
      roles: "RLS roles",
      name: "Name",
      caption: "Caption",
      type: "Type",
      server: "Server",
      database: "Database",
      details: "Details",
      table: "Table",
      column: "Column",
      dataType: "Data type",
      role: "Role",
      formatCol: "Format",
      hidden: "Hidden",
      yes: "Yes",
      no: "No",
      kind: "Kind",
      expression: "Expression / Formula",
      folder: "Folder",
      from: "From",
      to: "To",
      cardinality: "Cardinality",
      crossFilter: "Cross-filter",
      active: "Active",
      visualType: "Visual type",
      title: "Title",
      fields: "Fields",
      filters: "Filters",
      path: "Path",
      compressed: "Compressed",
      uncompressed: "Uncompressed",
      filterCalcPlaceholder: "Filter calculations by name, table, or formula…",
      noDataSources: "No data sources found in this report.",
      noTables: "No table definitions found in this report.",
      noCalculations: "No calculations, measures, parameters, or Power Query scripts found.",
      noMatchingCalcs: "No calculations match the current filter.",
      noRelationships: "No relationships or joins defined.",
      noPages: "No report pages, worksheets, or dashboards found.",
      noVisuals: "No visuals listed on this page.",
      noEntries: "Standalone XML workbook (no ZIP package entries).",
      permission: "Permission",
      rules: "Filter rules",
      truncatedNotice: "… {count} more items not shown.",
      customSql: "Custom SQL",
      dimensions: "{w} × {h}",
      pageFilters: "Filters: {list}",
      boundSources: "Data sources: {list}",
      hiddenTag: "Hidden",
    },
    "zh-CN": {
      subtitle: "{platform} 报表（{format}）· 只读",
      tabOverview: "概览",
      tabModel: "数据模型（{count}）",
      tabCalculations: "计算字段与公式（{count}）",
      tabPages: "页面与视觉对象（{count}）",
      tabPackage: "包结构（{count}）",
      platform: "平台",
      format: "格式",
      version: "版本",
      fileSize: "文件大小",
      dataSources: "数据源",
      tables: "数据表",
      calculations: "计算/度量",
      relationships: "表关系",
      pages: "页面 / 工作表",
      visuals: "视觉对象",
      roles: "行级安全角色",
      name: "名称",
      caption: "标题",
      type: "类型",
      server: "服务器",
      database: "数据库",
      details: "详情",
      table: "所属表",
      column: "字段",
      dataType: "数据类型",
      role: "角色",
      formatCol: "格式",
      hidden: "隐藏",
      yes: "是",
      no: "否",
      kind: "类别",
      expression: "表达式 / 公式",
      folder: "目录",
      from: "源字段",
      to: "目标字段",
      cardinality: "基数",
      crossFilter: "交叉筛选",
      active: "启用",
      visualType: "视觉类型",
      title: "标题",
      fields: "绑定字段",
      filters: "筛选器",
      path: "路径",
      compressed: "压缩大小",
      uncompressed: "原始大小",
      filterCalcPlaceholder: "按名称、表名或公式筛选计算字段…",
      noDataSources: "此报表中未发现数据源定义。",
      noTables: "此报表中未发现数据表定义。",
      noCalculations: "未发现计算字段、度量值、参数或 Power Query 脚本。",
      noMatchingCalcs: "没有匹配当前筛选条件的计算字段。",
      noRelationships: "未定义表关系或连接。",
      noPages: "未发现报表页面、工作表或仪表板。",
      noVisuals: "该页面未列出视觉对象。",
      noEntries: "独立 XML 工作簿（无 ZIP 包条目）。",
      permission: "权限",
      rules: "筛选规则",
      truncatedNotice: "……还有 {count} 项未显示。",
      customSql: "自定义 SQL",
      dimensions: "{w} × {h}",
      pageFilters: "筛选器：{list}",
      boundSources: "数据源：{list}",
      hiddenTag: "已隐藏",
    },
  });

  const shell = createInspectorShell({
    className: "anyfile-bi-viewer",
    title: doc.fileName,
    subtitle: interpolate(copy.subtitle, { platform: doc.platform, format: `.${doc.format}` }),
    viewportClassName: "anyfile-bi-viewer__viewport",
    extraStyles,
  });

  const totalVisuals = doc.pages.reduce((sum, page) => sum + page.visuals.length, 0);
  const summary: KeyValueItem[] = [
    { label: copy.platform, value: doc.platform },
    { label: copy.format, value: `.${doc.format}`, mono: true },
    ...(doc.version ? [{ label: copy.version, value: doc.version, mono: true }] : []),
    { label: copy.fileSize, value: formatBytes(doc.sizeBytes), mono: true },
    { label: copy.dataSources, value: String(doc.dataSources.length) },
    { label: copy.tables, value: String(doc.tables.length) },
    { label: copy.calculations, value: String(doc.calculations.length) },
    { label: copy.pages, value: String(doc.pages.length) },
    { label: copy.visuals, value: String(totalVisuals) },
  ];
  shell.viewport.append(createKeyValueList(summary, { variant: "cards" }));

  for (const warning of doc.warnings) {
    shell.viewport.append(createNotice(warning, "warning"));
  }

  const tabItems: { id: TabId; label: string }[] = [
    { id: "overview", label: copy.tabOverview },
    { id: "model", label: interpolate(copy.tabModel, { count: doc.tables.length }) },
    { id: "calculations", label: interpolate(copy.tabCalculations, { count: doc.calculations.length }) },
    { id: "pages", label: interpolate(copy.tabPages, { count: doc.pages.length }) },
  ];
  if (doc.packageEntries.length > 0) {
    tabItems.push({
      id: "package",
      label: interpolate(copy.tabPackage, { count: doc.packageEntries.length }),
    });
  }

  const panelHost = el("div", "anyfile-bi-viewer__panel");
  let panelDisposers: Array<() => void> = [];
  const clearPanel = () => {
    for (const dispose of panelDisposers) dispose();
    panelDisposers = [];
    panelHost.replaceChildren();
  };

  const trackTable = (table: ReturnType<typeof createDataTable>) => {
    panelDisposers.push(() => table.dispose());
    return table.element;
  };

  const renderOverview = () => {
    const metaEntries = Object.entries(doc.metadata);
    if (metaEntries.length > 0) {
      panelHost.append(
        createSection(
          copy.tabOverview,
          createKeyValueList(
            metaEntries.map(([k, v]) => ({ label: k, value: v, mono: true })),
            { variant: "cards" },
          ),
        ),
      );
    }

    if (doc.dataSources.length === 0) {
      panelHost.append(createSection(copy.dataSources, createNotice(copy.noDataSources, "info")));
    } else {
      const dsTable = createDataTable({
        columns: [
          { label: copy.caption },
          { label: copy.type, mono: true },
          { label: copy.server, mono: true },
          { label: copy.database, mono: true },
          { label: copy.details },
        ],
        rows: doc.dataSources.map((ds) => [
          ds.caption || ds.name,
          ds.type,
          ds.server || "—",
          ds.database || "—",
          ds.customSql ? `${ds.details ? `${ds.details} · ` : ""}${copy.customSql}: ${ds.customSql}` : ds.details || "—",
        ]),
        emptyMessage: copy.noDataSources,
      });
      panelHost.append(createSection(copy.dataSources, trackTable(dsTable)));
    }

    if (doc.roles.length > 0) {
      const roleTable = createDataTable({
        columns: [
          { label: copy.name },
          { label: copy.permission, mono: true },
          { label: copy.rules, mono: true },
        ],
        rows: doc.roles.map((r) => [
          r.name,
          r.permission,
          r.rules.map((rule) => `${rule.table}: ${rule.expression}`).join(" | ") || "—",
        ]),
        emptyMessage: "",
      });
      panelHost.append(createSection(copy.roles, trackTable(roleTable)));
    }
  };

  const renderModel = () => {
    if (doc.tables.length === 0) {
      panelHost.append(createSection(copy.tables, createNotice(copy.noTables, "info")));
    } else {
      let colBudget = MAX_RENDERED_COLUMNS;
      const visibleTables = doc.tables.slice(0, MAX_RENDERED_TABLES);
      for (const tbl of visibleTables) {
        const heading = `${tbl.name} (${tbl.columns.length} cols${tbl.measureCount ? `, ${tbl.measureCount} measures` : ""})`;
        const children: HTMLElement[] = [];
        if (tbl.description) children.push(el("p", "anyfile-inspector__muted", tbl.description));
        const cols = tbl.columns.slice(0, colBudget);
        colBudget -= cols.length;
        if (cols.length > 0) {
          const tableEl = createDataTable({
            columns: [
              { label: copy.column },
              { label: copy.dataType, mono: true },
              { label: copy.role },
              { label: copy.formatCol, mono: true },
              { label: copy.hidden },
            ],
            rows: cols.map((c) => [
              c.name,
              c.dataType,
              c.role || "—",
              c.format || "—",
              c.isHidden ? copy.yes : copy.no,
            ]),
            emptyMessage: "",
          });
          children.push(trackTable(tableEl));
        }
        panelHost.append(createSection(heading, children));
      }
      if (doc.tables.length > visibleTables.length) {
        panelHost.append(
          createNotice(
            interpolate(copy.truncatedNotice, { count: doc.tables.length - visibleTables.length }),
            "info",
          ),
        );
      }
    }

    if (doc.relationships.length === 0) {
      panelHost.append(createSection(copy.relationships, createNotice(copy.noRelationships, "info")));
    } else {
      const relTable = createDataTable({
        columns: [
          { label: copy.from, mono: true },
          { label: copy.to, mono: true },
          { label: copy.cardinality, mono: true },
          { label: copy.crossFilter },
          { label: copy.active },
        ],
        rows: doc.relationships.map((r) => [
          r.fromColumn ? `${r.fromTable}.${r.fromColumn}` : r.fromTable,
          r.toColumn ? `${r.toTable}.${r.toColumn}` : r.toTable,
          r.cardinality,
          r.crossFilter,
          r.isActive ? copy.yes : copy.no,
        ]),
        emptyMessage: copy.noRelationships,
      });
      panelHost.append(createSection(copy.relationships, trackTable(relTable)));
    }
  };

  const renderCalculations = () => {
    if (doc.calculations.length === 0) {
      panelHost.append(createNotice(copy.noCalculations, "info"));
      return;
    }

    const tableContainer = el("div", "anyfile-bi-viewer__panel");
    let currentTableDispose: (() => void) | undefined;

    const renderFilteredCalcs = (query: string) => {
      currentTableDispose?.();
      currentTableDispose = undefined;
      tableContainer.replaceChildren();

      const matches: BiCalculation[] = query
        ? doc.calculations.filter((c) =>
            `${c.name} ${c.table} ${c.kind} ${c.expression} ${c.folder}`.toLowerCase().includes(query),
          )
        : [...doc.calculations];

      const visible = matches.slice(0, MAX_RENDERED_CALCS);
      if (visible.length === 0) {
        tableContainer.append(createNotice(copy.noMatchingCalcs, "info"));
        return;
      }
      const tbl = createDataTable({
        columns: [
          { label: copy.name },
          { label: copy.table },
          { label: copy.kind, mono: true },
          { label: copy.dataType, mono: true },
          { label: copy.expression, mono: true },
        ],
        rows: visible.map((c) => [
          c.name,
          c.table || "—",
          c.kind,
          c.dataType || "—",
          c.expression || "—",
        ]),
        emptyMessage: copy.noMatchingCalcs,
      });
      currentTableDispose = () => tbl.dispose();
      tableContainer.append(tbl.element);
      if (matches.length > visible.length) {
        tableContainer.append(
          createNotice(
            interpolate(copy.truncatedNotice, { count: matches.length - visible.length }),
            "info",
          ),
        );
      }
    };

    const filter = createFilterInput({
      placeholder: copy.filterCalcPlaceholder,
      onInput: renderFilteredCalcs,
    });
    panelDisposers.push(() => {
      currentTableDispose?.();
      filter.dispose();
    });
    panelHost.append(filter.input, tableContainer);
    renderFilteredCalcs("");
  };

  const renderPages = () => {
    if (doc.pages.length === 0) {
      panelHost.append(createNotice(copy.noPages, "info"));
      return;
    }
    const visiblePages = doc.pages.slice(0, MAX_RENDERED_PAGES);
    for (const page of visiblePages) {
      const metaRow = el("div", "anyfile-bi-viewer__page-meta");
      metaRow.append(createBadge(page.kind, "accent"));
      if (page.width && page.height) {
        metaRow.append(createBadge(interpolate(copy.dimensions, { w: page.width, h: page.height })));
      }
      if (page.isHidden) metaRow.append(createBadge(copy.hiddenTag, "warning"));

      const children: HTMLElement[] = [metaRow];
      if (page.dataSources.length > 0) {
        children.push(
          el("p", "anyfile-inspector__muted", interpolate(copy.boundSources, { list: page.dataSources.join(", ") })),
        );
      }
      if (page.filters.length > 0) {
        children.push(
          el("p", "anyfile-inspector__muted", interpolate(copy.pageFilters, { list: page.filters.join(", ") })),
        );
      }
      if (page.visuals.length === 0) {
        children.push(el("p", "anyfile-inspector__muted", copy.noVisuals));
      } else {
        const vTable = createDataTable({
          columns: [
            { label: copy.visualType, mono: true },
            { label: copy.title },
            { label: copy.fields, mono: true },
            { label: copy.filters, mono: true },
          ],
          rows: page.visuals.map((v) => [
            v.type,
            v.title || v.name,
            v.fields.join(", ") || "—",
            v.filters.join(", ") || "—",
          ]),
          emptyMessage: copy.noVisuals,
        });
        children.push(trackTable(vTable));
      }
      panelHost.append(createSection(page.name, children));
    }
    if (doc.pages.length > visiblePages.length) {
      panelHost.append(
        createNotice(
          interpolate(copy.truncatedNotice, { count: doc.pages.length - visiblePages.length }),
          "info",
        ),
      );
    }
  };

  const renderPackage = () => {
    if (doc.packageEntries.length === 0) {
      panelHost.append(createNotice(copy.noEntries, "info"));
      return;
    }
    const visible = doc.packageEntries.slice(0, MAX_RENDERED_ENTRIES);
    const tbl = createDataTable({
      columns: [
        { label: copy.path, mono: true },
        { label: copy.compressed, align: "end", mono: true, nowrap: true },
        { label: copy.uncompressed, align: "end", mono: true, nowrap: true },
      ],
      rows: visible.map((e) => [
        e.path,
        formatBytes(e.compressedSize),
        formatBytes(e.uncompressedSize),
      ]),
      emptyMessage: copy.noEntries,
    });
    panelHost.append(trackTable(tbl));
    if (doc.packageEntries.length > visible.length) {
      panelHost.append(
        createNotice(
          interpolate(copy.truncatedNotice, { count: doc.packageEntries.length - visible.length }),
          "info",
        ),
      );
    }
  };

  const renderTab = (tabId: TabId) => {
    clearPanel();
    if (tabId === "overview") renderOverview();
    else if (tabId === "model") renderModel();
    else if (tabId === "calculations") renderCalculations();
    else if (tabId === "pages") renderPages();
    else if (tabId === "package") renderPackage();
  };

  const tabs = createTabBar<TabId>({
    items: tabItems,
    activeId: "overview",
    onChange: renderTab,
  });
  shell.onDispose(() => {
    clearPanel();
    tabs.dispose();
  });

  shell.viewport.append(tabs.element, panelHost);
  renderTab("overview");

  return {
    root: shell.root,
    dispose: shell.dispose,
  };
}

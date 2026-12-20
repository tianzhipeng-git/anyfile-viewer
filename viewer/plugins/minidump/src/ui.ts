import { selectMessages, type Locale } from "@anyfile/viewer-protocol";
import {
  createDataTable,
  createFilterInput,
  createInspectorShell,
  createKeyValueList,
  createNotice,
  createSection,
  createTabBar,
  el,
  formatBytes,
} from "@anyfile/viewer-ui";

import type { MinidumpReport } from "./model";

type ViewTab = "all" | "overview" | "exception" | "threads" | "modules" | "memory";
const INITIAL_ROW_LIMIT = 400;

const extraStyles = `
  .anyfile-minidump-viewer__more { margin-top:8px; }
  .anyfile-minidump-viewer__search { margin-inline-start:auto; max-width:260px; }
`;

function matchesQuery(row: readonly string[], query: string): boolean {
  return !query || row.some((cell) => cell.toLowerCase().includes(query));
}

export function createMinidumpView(fileName: string, report: MinidumpReport, locale: Locale) {
  const copy = selectMessages(locale, {
    en: {
      banner: "Read-only crash diagnostics · no symbols are resolved · nothing is uploaded",
      subtitle: "Minidump crash dump",
      filterPlaceholder: "Filter threads, modules, memory…",
      filterLabel: "Filter crash dump tables",
      tabAll: "All", tabOverview: "Overview", tabException: "Exception", tabThreads: "Threads",
      tabModules: "Modules", tabMemory: "Memory",
      fileSize: "File size", version: "Dump version", created: "Dump time", flags: "Flags",
      os: "Operating system", arch: "Architecture", processors: "Processors", servicePack: "Service pack",
      suite: "Product suite", pid: "Process ID", processCreated: "Process started",
      cpuTime: "CPU time", virtualMemory: "Virtual memory", exceptionTitle: "Exception",
      exceptionThread: "Faulting thread", exceptionCode: "Exception code", exceptionFlags: "Exception flags",
      exceptionAddress: "Exception address", exceptionParameters: "Parameters", noException: "This dump has no exception stream (on-demand or external dump).",
      streamsTitle: "Stream directory", threadsTitle: "Threads", modulesTitle: "Modules", memoryTitle: "Captured memory ranges",
      empty: "None", colType: "Stream", colId: "Type", colSize: "Size", colRva: "Offset",
      colThread: "Thread", colName: "Name", colPriority: "Priority", colSuspend: "Suspends", colTeb: "TEB",
      colStackStart: "Stack start", colStackSize: "Stack size", colBase: "Base address", colModuleSize: "Size",
      colVersion: "File version", colTimestamp: "Timestamp", colMemoryStart: "Start address",
      colDataOffset: "Data offset", showAll: (total: number) => `Show all ${total} rows`,
    },
    "zh-CN": {
      banner: "只读崩溃诊断信息 · 不解析符号 · 不上传文件",
      subtitle: "Minidump 崩溃转储",
      filterPlaceholder: "筛选线程、模块、内存…",
      filterLabel: "筛选崩溃转储表格",
      tabAll: "全部", tabOverview: "概览", tabException: "异常", tabThreads: "线程",
      tabModules: "模块", tabMemory: "内存",
      fileSize: "文件大小", version: "转储版本", created: "转储时间", flags: "标志",
      os: "操作系统", arch: "架构", processors: "处理器数", servicePack: "服务包",
      suite: "产品套件", pid: "进程 ID", processCreated: "进程启动时间",
      cpuTime: "CPU 时间", virtualMemory: "虚拟内存", exceptionTitle: "异常",
      exceptionThread: "出错线程", exceptionCode: "异常代码", exceptionFlags: "异常标志",
      exceptionAddress: "异常地址", exceptionParameters: "参数", noException: "该转储没有异常流（按需生成或外部转储）。",
      streamsTitle: "流目录", threadsTitle: "线程", modulesTitle: "模块", memoryTitle: "已捕获内存范围",
      empty: "无", colType: "流", colId: "类型编号", colSize: "大小", colRva: "文件偏移",
      colThread: "线程", colName: "名称", colPriority: "优先级", colSuspend: "挂起次数", colTeb: "TEB",
      colStackStart: "栈起始地址", colStackSize: "栈大小", colBase: "基址", colModuleSize: "大小",
      colVersion: "文件版本", colTimestamp: "时间戳", colMemoryStart: "起始地址",
      colDataOffset: "数据偏移", showAll: (total: number) => `显示全部 ${total} 行`,
    },
  });

  const shell = createInspectorShell({
    className: "anyfile-minidump-viewer",
    title: fileName,
    subtitle: `${copy.subtitle} · ${copy.banner}`,
    stats: [
      `${report.threadCount} threads`,
      `${report.moduleCount} modules`,
      formatBytes(report.fileSize, locale),
    ],
    extraStyles,
  });

  let activeTab: ViewTab = "all";
  let filterQuery = "";
  const expandedTables = new Set<string>();

  const tabs = createTabBar<ViewTab>({
    items: [
      { id: "all", label: copy.tabAll },
      { id: "overview", label: copy.tabOverview },
      { id: "exception", label: copy.tabException },
      { id: "threads", label: copy.tabThreads },
      { id: "modules", label: copy.tabModules },
      { id: "memory", label: copy.tabMemory },
    ],
    activeId: activeTab,
    onChange: (id) => {
      activeTab = id;
      renderViewport();
    },
  });
  shell.toolbar.append(tabs.element);

  const filter = createFilterInput({
    placeholder: copy.filterPlaceholder,
    ariaLabel: copy.filterLabel,
    className: "anyfile-minidump-viewer__search",
    onInput: (query) => {
      filterQuery = query;
      renderViewport();
    },
  });
  shell.toolbar.append(filter.input);
  shell.onDispose(() => {
    tabs.dispose();
    filter.dispose();
  });

  function appendTable(
    title: string,
    headers: readonly string[],
    rows: readonly (readonly string[])[],
    monoCols: ReadonlySet<number>,
    tableKey: string,
  ) {
    if (rows.length === 0) {
      shell.viewport.append(createSection(title, el("p", "anyfile-inspector__muted", copy.empty)));
      return;
    }
    const showAll = expandedTables.has(tableKey);
    const table = createDataTable({
      columns: headers.map((label, index) => ({ label, mono: monoCols.has(index) })),
      rows: showAll ? rows : rows.slice(0, INITIAL_ROW_LIMIT),
      stickyHeader: false,
      bordered: true,
    });
    const children: HTMLElement[] = [table.element];
    if (!showAll && rows.length > INITIAL_ROW_LIMIT) {
      const more = el("button", {
        className: "anyfile-inspector__btn anyfile-minidump-viewer__more",
        attrs: { type: "button" },
      }, copy.showAll(rows.length));
      more.addEventListener("click", () => {
        expandedTables.add(tableKey);
        renderViewport();
      });
      children.push(more);
    }
    shell.viewport.append(createSection(title, children));
  }

  function renderOverview() {
    const { system, process, exception } = report;
    const items = [
      { label: copy.fileSize, value: formatBytes(report.fileSize, locale) },
      { label: copy.version, value: report.implementation ? `${report.version} (impl ${report.implementation})` : report.version, mono: true },
      { label: copy.created, value: report.timestamp || "—", mono: true },
      { label: copy.flags, value: report.flags, mono: true },
      { label: copy.os, value: system ? `${system.platform} ${system.osVersion} (build ${system.build})` : "—" },
      { label: copy.arch, value: system?.architecture ?? "—" },
      { label: copy.processors, value: system ? String(system.processors) : "—" },
      { label: copy.servicePack, value: system?.servicePack || "—", hidden: !system?.servicePack },
      { label: copy.suite, value: system?.suite || "—", hidden: !system?.suite },
      { label: copy.pid, value: process ? String(process.pid) : "—", mono: true },
      { label: copy.processCreated, value: process?.createTime || "—", mono: true, hidden: !process },
      { label: copy.cpuTime, value: process ? [process.userTime, process.kernelTime].filter(Boolean).join(" / ") || "—" : "—", mono: true, hidden: !process },
      { label: copy.virtualMemory, value: report.memoryMap
        ? `${report.memoryMap.regions} regions · ${formatBytes(report.memoryMap.committedBytes, locale)}${report.memoryMap.truncated ? " (partial)" : ""}`
        : "—", hidden: !report.memoryMap },
      { label: copy.exceptionCode, value: exception ? `${exception.code} ${exception.codeName}`.trim() : "—", mono: true },
    ];
    shell.viewport.append(createKeyValueList(items, { variant: "cards" }));
    for (const notice of report.notices) shell.viewport.append(createNotice(notice, "warning"));
  }

  function renderException() {
    const { exception } = report;
    if (!exception) {
      shell.viewport.append(createSection(copy.exceptionTitle, el("p", "anyfile-inspector__muted", copy.noException)));
      return;
    }
    const items = [
      { label: copy.exceptionThread, value: String(exception.threadId), mono: true },
      { label: copy.exceptionCode, value: `${exception.code} ${exception.codeName}`.trim(), mono: true },
      { label: copy.exceptionFlags, value: exception.flags, mono: true },
      { label: copy.exceptionAddress, value: exception.address, mono: true },
    ];
    shell.viewport.append(createSection(copy.exceptionTitle, createKeyValueList(items, { variant: "cards" })));
    appendTable(
      copy.exceptionParameters,
      [copy.colId, copy.colDataOffset],
      exception.parameters.map((value, index) => [String(index), value] as const).filter((row) => matchesQuery(row, filterQuery)),
      new Set([0, 1]),
      "params",
    );
  }

  function renderThreads() {
    const rows = report.threads
      .map((thread) => [
        String(thread.id),
        thread.name,
        String(thread.priority),
        String(thread.suspendCount),
        thread.teb,
        thread.stackStart,
        formatBytes(thread.stackSize, locale),
      ] as const)
      .filter((row) => matchesQuery(row, filterQuery));
    appendTable(
      copy.threadsTitle,
      [copy.colThread, copy.colName, copy.colPriority, copy.colSuspend, copy.colTeb, copy.colStackStart, copy.colStackSize],
      rows,
      new Set([0, 2, 3, 4, 5, 6]),
      "threads",
    );
  }

  function renderModules() {
    const rows = report.modules
      .map((module) => [
        module.base,
        formatBytes(module.size, locale),
        module.name,
        module.version,
        module.timestamp,
      ] as const)
      .filter((row) => matchesQuery(row, filterQuery));
    appendTable(
      copy.modulesTitle,
      [copy.colBase, copy.colModuleSize, copy.colName, copy.colVersion, copy.colTimestamp],
      rows,
      new Set([0, 1, 4]),
      "modules",
    );
  }

  function renderMemory() {
    const rows = report.memoryRanges
      .map((range) => [range.start, formatBytes(range.size, locale), range.dataOffset] as const)
      .filter((row) => matchesQuery(row, filterQuery));
    appendTable(
      copy.memoryTitle,
      [copy.colMemoryStart, copy.colSize, copy.colDataOffset],
      rows,
      new Set([0, 2]),
      "memory",
    );
  }

  function renderStreams() {
    const rows = report.streams
      .filter((stream) => stream.type !== 0)
      .map((stream) => [stream.name, String(stream.type), formatBytes(stream.size, locale), `0x${stream.rva.toString(16)}`] as const)
      .filter((row) => matchesQuery(row, filterQuery));
    appendTable(
      copy.streamsTitle,
      [copy.colType, copy.colId, copy.colSize, copy.colRva],
      rows,
      new Set([1, 2, 3]),
      "streams",
    );
  }

  function renderViewport() {
    shell.viewport.replaceChildren();
    if (activeTab === "all" || activeTab === "overview") {
      renderOverview();
      renderStreams();
    }
    if (activeTab === "all" || activeTab === "exception") renderException();
    if (activeTab === "all" || activeTab === "threads") renderThreads();
    if (activeTab === "all" || activeTab === "modules") renderModules();
    if (activeTab === "all" || activeTab === "memory") renderMemory();
  }

  renderViewport();
  return { root: shell.root, dispose: () => shell.dispose() };
}

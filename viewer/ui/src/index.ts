import {
  createSqlConsoleElements,
  formatSqlErrorMessage,
  type SqlConsoleElements,
  type SqlConsoleOptions,
} from "./sql-console";
import { tableViewerStyles } from "./styles";

export type { SqlConsoleOptions } from "./sql-console";

export {
  VIEWER_THEME_TOKEN_NAMES,
  viewerTheme,
  type ViewerThemeTokenName,
} from "./tokens";
export {
  el,
  formatBytes,
  type ElChild,
  type ElProps,
  type FormatBytesOptions,
} from "./dom";
export {
  createInspectorShell,
  createKeyValueList,
  type InspectorShell,
  type InspectorShellOptions,
  type KeyValueItem,
  type KeyValueListOptions,
} from "./inspector";
export {
  createInspectorViewer,
  type CreateInspectorViewerOptions,
  type InspectorViewHandle,
  type InspectorViewResult,
  type InspectorViewerMessages,
} from "./inspector-viewer";
export {
  createDataTable,
  type DataTable,
  type DataTableColumn,
  type DataTableOptions,
  type DataTableRow,
  type DataTableRowObject,
  type SortDirection,
} from "./data-table";
export {
  createBadge,
  createFilterInput,
  createNotice,
  createPager,
  createSection,
  createTabBar,
  type FilterInput,
  type FilterInputOptions,
  type InspectorBadge,
  type InspectorTone,
  type Pager,
  type PagerOptions,
  type TabBar,
  type TabBarOptions,
  type TabItem,
} from "./controls";
export { inspectorStyles } from "./inspector-styles";

export type TableViewerOption = {
  readonly id: string;
  readonly label: string;
};

export type TableViewerColumn = {
  readonly label: string;
  readonly type?: string;
};

export type TableViewerPage = {
  readonly columns: readonly TableViewerColumn[];
  readonly rows: readonly (readonly string[])[];
  readonly rowOffset: number;
  readonly hasMore: boolean;
  readonly meta: string;
  readonly emptyMessage: string;
};

export type PagedTableViewerOptions = {
  readonly className: string;
  readonly fileName: string;
  readonly options: readonly TableViewerOption[];
  readonly selectorLabel: string;
  readonly selectorDataAttribute: string;
  readonly previousLabel: string;
  readonly nextLabel: string;
  readonly queryFailedMessage: string;
  readonly signal: AbortSignal;
  readonly loadPage: (
    optionId: string,
    pageIndex: number,
  ) => TableViewerPage | Promise<TableViewerPage>;
  readonly sqlConsole?: SqlConsoleOptions;
};

export type PagedTableViewer = {
  readonly root: HTMLElement;
  dispose(): void;
};

function renderMessage(viewport: HTMLElement, message: string, role?: "alert") {
  const element = document.createElement("div");
  element.className = "anyfile-table-viewer__empty";
  if (role) element.setAttribute("role", role);
  element.textContent = message;
  viewport.replaceChildren(element);
}

function renderTable(viewport: HTMLElement, page: TableViewerPage) {
  if (page.rows.length === 0 || page.columns.length === 0) {
    renderMessage(viewport, page.emptyMessage);
    return;
  }

  const table = document.createElement("table");
  const head = document.createElement("thead");
  const headerRow = document.createElement("tr");
  const corner = document.createElement("th");
  corner.className = "anyfile-table-viewer__row-number";
  corner.scope = "col";
  headerRow.append(corner);
  for (const column of page.columns) {
    const header = document.createElement("th");
    header.scope = "col";
    header.textContent = column.label;
    header.title = column.type ? `${column.label} (${column.type})` : column.label;
    if (column.type) {
      const type = document.createElement("span");
      type.className = "anyfile-table-viewer__type";
      type.textContent = column.type;
      header.append(type);
    }
    headerRow.append(header);
  }
  head.append(headerRow);
  table.append(head);

  const body = document.createElement("tbody");
  page.rows.forEach((row, rowIndex) => {
    const rowElement = document.createElement("tr");
    const rowNumber = document.createElement("th");
    rowNumber.className = "anyfile-table-viewer__row-number";
    rowNumber.scope = "row";
    rowNumber.textContent = String(page.rowOffset + rowIndex + 1);
    rowElement.append(rowNumber);
    for (let columnIndex = 0; columnIndex < page.columns.length; columnIndex += 1) {
      const cell = document.createElement("td");
      const value = row[columnIndex] ?? "";
      cell.textContent = value;
      cell.title = value;
      rowElement.append(cell);
    }
    body.append(rowElement);
  });
  table.append(body);
  viewport.replaceChildren(table);
}

function createRoot(options: PagedTableViewerOptions) {
  const root = document.createElement("div");
  root.className = `anyfile-table-viewer ${options.className}`;
  const style = document.createElement("style");
  style.textContent = tableViewerStyles;
  const toolbar = document.createElement("div");
  toolbar.className = "anyfile-table-viewer__toolbar";
  const title = document.createElement("strong");
  title.className = "anyfile-table-viewer__name";
  title.textContent = options.fileName;
  title.title = options.fileName;
  const select = document.createElement("select");
  select.dataset[options.selectorDataAttribute] = "";
  select.setAttribute("aria-label", options.selectorLabel);
  for (const item of options.options) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.label;
    select.append(option);
  }
  select.hidden = options.options.length <= 1;
  const previous = document.createElement("button");
  previous.type = "button";
  previous.dataset.previous = "";
  previous.textContent = options.previousLabel;
  const next = document.createElement("button");
  next.type = "button";
  next.dataset.next = "";
  next.textContent = options.nextLabel;
  const sql: SqlConsoleElements | undefined = options.sqlConsole
    ? createSqlConsoleElements(options.sqlConsole, select.value)
    : undefined;
  const meta = document.createElement("span");
  meta.className = "anyfile-table-viewer__meta";
  meta.dataset.meta = "";
  const viewport = document.createElement("div");
  viewport.className = "anyfile-table-viewer__viewport";
  viewport.dataset.viewport = "";
  toolbar.append(title, select, previous, next, ...(sql ? [sql.toggleButton] : []), meta);
  root.append(style, toolbar, ...(sql ? [sql.panel] : []), viewport);
  return { root, select, previous, next, meta, viewport, sql };
}

export async function createPagedTableViewer(
  options: PagedTableViewerOptions,
): Promise<PagedTableViewer> {
  const elements = createRoot(options);
  let pageIndex = 0;
  let mode: "table" | "sql" = "table";
  let activeSql = "";
  let userEditedSql = false;
  let currentPage: TableViewerPage | undefined;
  let requestId = 0;
  let active = true;

  const setSqlError = (message: string | null) => {
    if (!elements.sql) return;
    elements.sql.errorBox.textContent = message ?? "";
    elements.sql.errorBox.hidden = !message;
  };
  const setControlsBusy = (busy: boolean) => {
    elements.select.disabled = busy;
    elements.previous.disabled = busy || pageIndex === 0;
    elements.next.disabled = busy || !currentPage?.hasMore;
    if (elements.sql) {
      elements.sql.runButton.disabled = busy;
      elements.sql.resetButton.disabled = busy;
    }
  };
  const applyPage = (
    page: TableViewerPage,
    currentRequest: number,
    nextMode: "table" | "sql",
    targetPage: number,
    sqlText?: string,
  ) => {
    if (!active || options.signal.aborted || currentRequest !== requestId) return;
    mode = nextMode;
    pageIndex = targetPage;
    if (nextMode === "sql" && sqlText !== undefined) {
      activeSql = sqlText;
    } else if (nextMode === "table") {
      activeSql = "";
    }
    currentPage = page;
    setSqlError(null);
    if (elements.sql) {
      elements.sql.resetButton.hidden = mode !== "sql";
    }
    renderTable(elements.viewport, page);
    elements.meta.textContent = page.meta;
  };
  const finishRequest = (currentRequest: number) => {
    if (active && currentRequest === requestId) {
      setControlsBusy(false);
    }
  };
  const handleTableError = (error: unknown, showError: boolean) => {
    if (!showError) throw error;
    if (!active || options.signal.aborted) return;
    renderMessage(elements.viewport, options.queryFailedMessage, "alert");
  };
  const handleSqlError = (error: unknown) => {
    if (!active || options.signal.aborted) return;
    const message = formatSqlErrorMessage(error, options.queryFailedMessage);
    if (elements.sql && !elements.sql.panel.hidden) {
      setSqlError(message);
    } else {
      renderMessage(elements.viewport, message, "alert");
    }
  };
  const loadTablePage = (targetPage: number, showError: boolean): void | Promise<void> => {
    const currentRequest = ++requestId;
    setControlsBusy(true);
    try {
      const result = options.loadPage(elements.select.value, targetPage);
      if (result instanceof Promise) {
        return result.then(
          (page) => {
            applyPage(page, currentRequest, "table", targetPage);
            finishRequest(currentRequest);
          },
          (error: unknown) => {
            try {
              handleTableError(error, showError);
            } finally {
              finishRequest(currentRequest);
            }
          },
        );
      }
      applyPage(result, currentRequest, "table", targetPage);
    } catch (error) {
      handleTableError(error, showError);
    }
    finishRequest(currentRequest);
  };
  const loadSqlPage = (sqlText: string, targetPage: number): void | Promise<void> => {
    if (!options.sqlConsole) return;
    const currentRequest = ++requestId;
    setControlsBusy(true);
    try {
      const result = options.sqlConsole.runQuery(sqlText, targetPage);
      if (result instanceof Promise) {
        return result.then(
          (page) => {
            applyPage(page, currentRequest, "sql", targetPage, sqlText);
            finishRequest(currentRequest);
          },
          (error: unknown) => {
            handleSqlError(error);
            finishRequest(currentRequest);
          },
        );
      }
      applyPage(result, currentRequest, "sql", targetPage, sqlText);
    } catch (error) {
      handleSqlError(error);
    }
    finishRequest(currentRequest);
  };
  const changeOption = () => {
    pageIndex = 0;
    currentPage = undefined;
    if (elements.sql && options.sqlConsole && (!userEditedSql || !elements.sql.input.value.trim())) {
      elements.sql.input.value = options.sqlConsole.defaultQuery(elements.select.value);
    }
    void loadTablePage(0, true);
  };
  const previousPage = () => {
    const targetPage = Math.max(0, pageIndex - 1);
    if (mode === "sql") {
      void loadSqlPage(activeSql, targetPage);
    } else {
      void loadTablePage(targetPage, true);
    }
  };
  const nextPage = () => {
    const targetPage = pageIndex + 1;
    if (mode === "sql") {
      void loadSqlPage(activeSql, targetPage);
    } else {
      void loadTablePage(targetPage, true);
    }
  };
  const toggleSqlPanel = () => {
    if (!elements.sql || !options.sqlConsole) return;
    const opening = elements.sql.panel.hidden;
    elements.sql.panel.hidden = !opening;
    elements.sql.toggleButton.setAttribute("aria-expanded", String(opening));
    if (opening) {
      if (!elements.sql.input.value.trim()) {
        elements.sql.input.value = options.sqlConsole.defaultQuery(elements.select.value);
      }
      elements.sql.input.focus();
    }
  };
  const runSql = () => {
    if (!elements.sql) return;
    void loadSqlPage(elements.sql.input.value, 0);
  };
  const resetToTable = () => {
    pageIndex = 0;
    currentPage = undefined;
    void loadTablePage(0, true);
  };
  const markSqlEdited = () => {
    userEditedSql = true;
  };
  const handleSqlKeydown = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      runSql();
    }
  };

  elements.select.addEventListener("change", changeOption);
  elements.previous.addEventListener("click", previousPage);
  elements.next.addEventListener("click", nextPage);
  if (elements.sql) {
    elements.sql.toggleButton.addEventListener("click", toggleSqlPanel);
    elements.sql.runButton.addEventListener("click", runSql);
    elements.sql.resetButton.addEventListener("click", resetToTable);
    elements.sql.input.addEventListener("input", markSqlEdited);
    elements.sql.input.addEventListener("keydown", handleSqlKeydown);
  }

  const removeListeners = () => {
    elements.select.removeEventListener("change", changeOption);
    elements.previous.removeEventListener("click", previousPage);
    elements.next.removeEventListener("click", nextPage);
    if (elements.sql) {
      elements.sql.toggleButton.removeEventListener("click", toggleSqlPanel);
      elements.sql.runButton.removeEventListener("click", runSql);
      elements.sql.resetButton.removeEventListener("click", resetToTable);
      elements.sql.input.removeEventListener("input", markSqlEdited);
      elements.sql.input.removeEventListener("keydown", handleSqlKeydown);
    }
  };

  try {
    await loadTablePage(0, false);
  } catch (error) {
    active = false;
    removeListeners();
    throw error;
  }

  return {
    root: elements.root,
    dispose() {
      if (!active) return;
      active = false;
      requestId += 1;
      removeListeners();
      elements.root.remove();
    },
  };
}

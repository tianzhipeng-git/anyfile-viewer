import type { TableViewerPage } from "./index";

export type SqlConsoleOptions = {
  readonly toggleLabel: string;
  readonly inputLabel: string;
  readonly placeholder: string;
  readonly runLabel: string;
  readonly resetLabel: string;
  readonly hintLabel: string;
  readonly defaultQuery: (optionId: string) => string;
  readonly runQuery: (
    sql: string,
    pageIndex: number,
  ) => TableViewerPage | Promise<TableViewerPage>;
};

export type SqlConsoleElements = {
  readonly toggleButton: HTMLButtonElement;
  readonly panel: HTMLDivElement;
  readonly input: HTMLTextAreaElement;
  readonly runButton: HTMLButtonElement;
  readonly resetButton: HTMLButtonElement;
  readonly errorBox: HTMLDivElement;
};

let panelCounter = 0;

export function createSqlConsoleElements(
  options: SqlConsoleOptions,
  initialOptionId: string,
): SqlConsoleElements {
  const panelId = `anyfile-sql-panel-${++panelCounter}`;

  const toggleButton = document.createElement("button");
  toggleButton.type = "button";
  toggleButton.className = "anyfile-table-viewer__sql-toggle";
  toggleButton.dataset.sqlToggle = "";
  toggleButton.textContent = options.toggleLabel;
  toggleButton.setAttribute("aria-expanded", "false");
  toggleButton.setAttribute("aria-controls", panelId);

  const panel = document.createElement("div");
  panel.id = panelId;
  panel.className = "anyfile-table-viewer__sql";
  panel.dataset.sqlPanel = "";
  panel.hidden = true;

  const input = document.createElement("textarea");
  input.className = "anyfile-table-viewer__sql-input";
  input.dataset.sqlInput = "";
  input.rows = 3;
  input.spellcheck = false;
  input.setAttribute("aria-label", options.inputLabel);
  input.placeholder = options.placeholder;
  input.value = options.defaultQuery(initialOptionId);

  const actions = document.createElement("div");
  actions.className = "anyfile-table-viewer__sql-actions";

  const runButton = document.createElement("button");
  runButton.type = "button";
  runButton.className = "anyfile-table-viewer__sql-run";
  runButton.dataset.sqlRun = "";
  runButton.textContent = options.runLabel;

  const resetButton = document.createElement("button");
  resetButton.type = "button";
  resetButton.dataset.sqlReset = "";
  resetButton.textContent = options.resetLabel;
  resetButton.hidden = true;

  const hint = document.createElement("span");
  hint.className = "anyfile-table-viewer__sql-hint";
  hint.textContent = options.hintLabel;

  actions.append(runButton, resetButton, hint);

  const errorBox = document.createElement("div");
  errorBox.className = "anyfile-table-viewer__sql-error";
  errorBox.dataset.sqlError = "";
  errorBox.setAttribute("role", "alert");
  errorBox.hidden = true;

  panel.append(input, actions, errorBox);
  return { toggleButton, panel, input, runButton, resetButton, errorBox };
}

export function formatSqlErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    const firstLine = error.message.split(/\r?\n/, 1)[0]?.trim();
    if (firstLine) {
      return firstLine.length > 240 ? `${firstLine.slice(0, 237)}...` : firstLine;
    }
  }
  return fallback;
}

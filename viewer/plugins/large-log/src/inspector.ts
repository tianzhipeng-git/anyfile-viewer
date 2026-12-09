import {
  formatByteSize,
  parseDelimitedLine,
  tryParseJsonObject,
  type LogLevel,
  type StreamFileMode,
} from "./format";

export interface InspectorCopy {
  readonly lineDetails: string;
  readonly lineNum: (n: number) => string;
  readonly byteOffset: (offset: string) => string;
  readonly jumpContext: string;
  readonly close: string;
  readonly truncatedNote: string;
  readonly field: string;
  readonly value: string;
}

export interface InspectedLine {
  readonly lineNumber?: number;
  readonly byteOffset: number;
  readonly byteLength: number;
  readonly level: LogLevel;
  readonly text: string;
  readonly truncated: boolean;
  readonly canJumpContext: boolean;
}

export interface LineInspectorController {
  readonly element: HTMLElement;
  show(line: InspectedLine): void;
  hide(): void;
}

export function createLineInspector(
  mode: StreamFileMode,
  headers: readonly string[],
  copy: InspectorCopy,
  onJumpToOffset: (byteOffset: number) => void,
): LineInspectorController {
  const panel = document.createElement("div");
  panel.className = "anyfile-log__inspector";
  panel.setAttribute("role", "region");
  panel.setAttribute("aria-label", copy.lineDetails);

  const renderFieldTable = (entries: readonly [string, string][]) => {
    const table = document.createElement("table");
    table.className = "anyfile-log__inspector-table";
    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    const thKey = document.createElement("th");
    thKey.textContent = copy.field;
    const thVal = document.createElement("th");
    thVal.textContent = copy.value;
    headerRow.append(thKey, thVal);
    thead.append(headerRow);
    table.append(thead);

    const tbody = document.createElement("tbody");
    for (const [key, value] of entries) {
      const tr = document.createElement("tr");
      const th = document.createElement("th");
      th.textContent = key;
      const td = document.createElement("td");
      td.textContent = value;
      tr.append(th, td);
      tbody.append(tr);
    }
    table.append(tbody);
    return table;
  };

  const hide = () => {
    panel.classList.remove("anyfile-log__inspector--open");
    panel.replaceChildren();
  };

  const show = (line: InspectedLine) => {
    panel.replaceChildren();
    panel.classList.add("anyfile-log__inspector--open");

    const head = document.createElement("div");
    head.className = "anyfile-log__inspector-head";

    const title = document.createElement("span");
    const parts: string[] = [];
    if (line.lineNumber !== undefined) parts.push(copy.lineNum(line.lineNumber));
    parts.push(copy.byteOffset(`0x${line.byteOffset.toString(16).toUpperCase()}`));
    parts.push(formatByteSize(line.byteLength));
    if (line.level !== "unknown") parts.push(line.level.toUpperCase());
    title.textContent = parts.join(" · ");

    const actions = document.createElement("div");
    actions.className = "anyfile-log__inspector-actions";

    if (line.canJumpContext) {
      const jumpBtn = document.createElement("button");
      jumpBtn.type = "button";
      jumpBtn.className = "anyfile-log__btn";
      jumpBtn.textContent = copy.jumpContext;
      jumpBtn.addEventListener("click", () => onJumpToOffset(line.byteOffset));
      actions.append(jumpBtn);
    }

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "anyfile-log__btn";
    closeBtn.textContent = copy.close;
    closeBtn.addEventListener("click", hide);
    actions.append(closeBtn);

    head.append(title, actions);
    panel.append(head);

    if (mode === "csv" || mode === "tsv") {
      const delimiter = mode === "tsv" ? "\t" : ",";
      const cells = parseDelimitedLine(line.text, delimiter);
      const entries: [string, string][] = cells.map((cell, idx) => [
        headers[idx] ?? `col_${idx + 1}`,
        cell,
      ]);
      panel.append(renderFieldTable(entries));
    } else {
      const jsonObj = tryParseJsonObject(line.text);
      if (jsonObj) {
        const entries: [string, string][] = Object.entries(jsonObj).map(([k, v]) => [
          k,
          typeof v === "string" ? v : JSON.stringify(v),
        ]);
        panel.append(renderFieldTable(entries));
        const pre = document.createElement("pre");
        pre.className = "anyfile-log__inspector-pre";
        pre.textContent = JSON.stringify(jsonObj, null, 2);
        panel.append(pre);
      } else {
        const pre = document.createElement("pre");
        pre.className = "anyfile-log__inspector-pre";
        pre.textContent = line.text;
        panel.append(pre);
      }
    }

    if (line.truncated) {
      const note = document.createElement("div");
      note.style.marginTop = "6px";
      note.style.opacity = "0.75";
      note.textContent = copy.truncatedNote;
      panel.append(note);
    }
  };

  return { element: panel, show, hide };
}

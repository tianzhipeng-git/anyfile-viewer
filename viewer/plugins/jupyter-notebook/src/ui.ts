import { interpolate, selectMessages, type Locale } from "@anyfile/viewer-protocol";
import { createInspectorShell, createKeyValueList, createNotice, el } from "@anyfile/viewer-ui";

import type { NotebookCell, NotebookDocument, NotebookOutput } from "./parser";

const MAX_RENDERED_CELLS = 2_000;
const MAX_RENDERED_SOURCE = 20_000;

const extraStyles = `
  .anyfile-notebook-viewer__cell { border: 1px solid var(--viewer-border); border-radius: 8px; padding: 10px 12px; margin: 0 0 10px; }
  .anyfile-notebook-viewer__cell-head { display: flex; gap: 8px; align-items: center; margin: 0 0 6px; color: var(--viewer-muted); font-size: 11px; }
  .anyfile-notebook-viewer__cell-source { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.5 var(--viewer-font-mono); }
  .anyfile-notebook-viewer__cell-output { margin: 8px 0 0; padding: 8px 10px; border-left: 3px solid var(--viewer-border); background: var(--viewer-surface); white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.5 var(--viewer-font-mono); }
  .anyfile-notebook-viewer__cell-output--error { border-left-color: var(--viewer-danger); }
  .anyfile-notebook-viewer__image { margin: 8px 0 0; padding: 6px 10px; border: 1px dashed var(--viewer-border); border-radius: 6px; color: var(--viewer-muted); font-size: 12px; }
`;

function outputText(output: NotebookOutput): string | null {
  if (output.kind === "stream" || output.kind === "result") return output.text;
  if (output.kind === "error") {
    return output.traceback || `${output.name}: ${output.value}`;
  }
  return null;
}

function cellLabel(cell: NotebookCell): string {
  if (cell.cellType === "code") {
    return cell.executionCount === null ? "In [ ]" : `In [${cell.executionCount}]`;
  }
  return cell.cellType;
}

function createCellElement(cell: NotebookCell, title: string): HTMLElement {
  const head = el("div", "anyfile-notebook-viewer__cell-head",
    el("strong", undefined, title),
    el("span", undefined, cellLabel(cell)),
  );
  const source = cell.source.length > MAX_RENDERED_SOURCE
    ? `${cell.source.slice(0, MAX_RENDERED_SOURCE)}\n…`
    : cell.source;
  const children: (HTMLElement | string)[] = [head, el("pre", "anyfile-notebook-viewer__cell-source", source)];
  for (const output of cell.outputs) {
    const text = outputText(output);
    if (text !== null && text.length > 0) {
      const className = output.kind === "error"
        ? "anyfile-notebook-viewer__cell-output anyfile-notebook-viewer__cell-output--error"
        : "anyfile-notebook-viewer__cell-output";
      children.push(el("pre", className, text));
    }
    if (output.kind === "result") {
      for (const image of output.images) children.push(el("p", "anyfile-notebook-viewer__image", image.placeholder));
    }
  }
  return el("article", "anyfile-notebook-viewer__cell", ...children);
}

export function createNotebookView(fileName: string, document: NotebookDocument, locale: Locale) {
  const copy = selectMessages(locale, {
    en: {
      description: "Jupyter Notebook · images and HTML are not executed",
      cells: "Cells", code: "Code", markdown: "Markdown", raw: "Raw",
      kernel: "Kernel", language: "Language", format: "nbformat",
      limit: `Only the first ${MAX_RENDERED_CELLS} cells are rendered.`,
      cellTitle: "Cell {index}",
      empty: "This notebook has no cells.",
    },
    "zh-CN": {
      description: "Jupyter Notebook · 不执行图片与 HTML 内容",
      cells: "单元格", code: "代码", markdown: "Markdown", raw: "原始",
      kernel: "内核", language: "语言", format: "nbformat",
      limit: `仅渲染前 ${MAX_RENDERED_CELLS} 个单元格。`,
      cellTitle: "单元格 {index}",
      empty: "此 notebook 没有单元格。",
    },
  });

  const shell = createInspectorShell({
    className: "anyfile-notebook-viewer",
    title: fileName,
    subtitle: copy.description,
    viewportClassName: "anyfile-notebook-viewer__viewport",
    extraStyles,
  });

  const counts = { code: 0, markdown: 0, raw: 0, unknown: 0 };
  for (const cell of document.cells) counts[cell.cellType] += 1;
  shell.viewport.append(createKeyValueList([
    { label: copy.format, value: `${document.nbformat}.${document.nbformatMinor}` },
    { label: copy.kernel, value: document.kernelName ?? "—" },
    { label: copy.language, value: document.language ?? document.kernelLanguage ?? "—" },
    { label: copy.cells, value: String(document.cells.length) },
    { label: copy.code, value: String(counts.code) },
    { label: copy.markdown, value: String(counts.markdown) },
    { label: copy.raw, value: String(counts.raw) },
  ], { variant: "cards" }));

  for (const warning of document.warnings) shell.viewport.append(createNotice(warning, "warning"));

  if (document.cells.length === 0) {
    shell.viewport.append(createNotice(copy.empty, "info"));
  } else {
    const list = el("div", "anyfile-notebook-viewer__cells");
    document.cells.slice(0, MAX_RENDERED_CELLS).forEach((cell, index) => {
      list.append(createCellElement(cell, interpolate(copy.cellTitle, { index: index + 1 })));
    });
    shell.viewport.append(list);
    if (document.cells.length > MAX_RENDERED_CELLS) shell.viewport.append(createNotice(copy.limit, "info"));
  }

  return { root: shell.root, dispose: () => shell.dispose() };
}

import { interpolate, selectMessages, type Locale } from "@anyfile/viewer-protocol";
import { createInspectorShell, createKeyValueList, createNotice, el } from "@anyfile/viewer-ui";

import {
  decodeNotebookImage,
  MAX_SINGLE_IMAGE_BYTES,
  MAX_WEB_RENDERED_IMAGES,
  MAX_WEB_TOTAL_IMAGE_BYTES,
} from "./images";
import type { NotebookCell, NotebookDocument, NotebookImage, NotebookOutput } from "./parser";

const MAX_RENDERED_CELLS = 2_000;
const MAX_RENDERED_SOURCE = 20_000;

const extraStyles = `
  .anyfile-notebook-viewer__cell { border: 1px solid var(--viewer-border); border-radius: 8px; padding: 10px 12px; margin: 0 0 10px; }
  .anyfile-notebook-viewer__cell-head { display: flex; gap: 8px; align-items: center; margin: 0 0 6px; color: var(--viewer-muted); font-size: 11px; }
  .anyfile-notebook-viewer__cell-source { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.5 var(--viewer-font-mono); }
  .anyfile-notebook-viewer__cell-output { margin: 8px 0 0; padding: 8px 10px; border-left: 3px solid var(--viewer-border); background: var(--viewer-surface); white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.5 var(--viewer-font-mono); }
  .anyfile-notebook-viewer__cell-output--error { border-left-color: var(--viewer-danger); }
  .anyfile-notebook-viewer__figure { margin: 8px 0 0; padding: 8px; border: 1px solid var(--viewer-border); border-radius: 6px; background: var(--viewer-surface); }
  .anyfile-notebook-viewer__img { display: block; max-width: 100%; max-height: 520px; width: auto; height: auto; border-radius: 4px; background: #fff; padding: 4px; }
  .anyfile-notebook-viewer__caption { margin-top: 6px; color: var(--viewer-muted); font-size: 11px; }
  .anyfile-notebook-viewer__image { margin: 8px 0 0; padding: 6px 10px; border: 1px dashed var(--viewer-border); border-radius: 6px; color: var(--viewer-muted); font-size: 12px; }
`;

interface ImageRenderState {
  renderedCount: number;
  renderedBytes: number;
  readonly objectUrls: string[];
}

interface NotebookCopy {
  readonly description: string;
  readonly cells: string;
  readonly code: string;
  readonly markdown: string;
  readonly raw: string;
  readonly images: string;
  readonly kernel: string;
  readonly language: string;
  readonly format: string;
  readonly limit: string;
  readonly cellTitle: string;
  readonly empty: string;
  readonly imageCaption: string;
  readonly svgSanitized: string;
  readonly imageTooLarge: string;
  readonly imageBudget: string;
  readonly imageInvalid: string;
  readonly imageLoadFailed: string;
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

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

function createImageElement(image: NotebookImage, copy: NotebookCopy, state: ImageRenderState): HTMLElement {
  if (state.renderedCount >= MAX_WEB_RENDERED_IMAGES) {
    return el("p", "anyfile-notebook-viewer__image", interpolate(copy.imageBudget, {
      label: image.label,
      size: formatByteSize(image.byteLength),
    }));
  }

  const remainingBudget = Math.min(MAX_SINGLE_IMAGE_BYTES, MAX_WEB_TOTAL_IMAGE_BYTES - state.renderedBytes);
  if (remainingBudget <= 0) {
    return el("p", "anyfile-notebook-viewer__image", interpolate(copy.imageBudget, {
      label: image.label,
      size: formatByteSize(image.byteLength),
    }));
  }

  const decoded = decodeNotebookImage(image, remainingBudget);
  if (!decoded.ok) {
    const template = decoded.reason === "too-large" ? copy.imageTooLarge : copy.imageInvalid;
    return el("p", "anyfile-notebook-viewer__image", interpolate(template, {
      label: image.label,
      size: formatByteSize(image.byteLength),
    }));
  }

  state.renderedCount += 1;
  state.renderedBytes += decoded.bytes.byteLength;

  const blob = new Blob([decoded.bytes as Uint8Array<ArrayBuffer>], { type: decoded.mimeType });
  const objectUrl = URL.createObjectURL(blob);
  state.objectUrls.push(objectUrl);

  const captionParts = [
    interpolate(copy.imageCaption, {
      label: image.label,
      size: formatByteSize(decoded.bytes.byteLength),
      index: image.index,
    }),
  ];
  if (decoded.sanitizedRemoved > 0) {
    captionParts.push(interpolate(copy.svgSanitized, { count: decoded.sanitizedRemoved }));
  }
  const captionText = captionParts.join(" · ");

  const figure = el("figure", "anyfile-notebook-viewer__figure");
  const img = document.createElement("img");
  img.className = "anyfile-notebook-viewer__img";
  img.src = objectUrl;
  img.alt = captionText;
  img.loading = "lazy";
  img.decoding = "async";
  img.onerror = () => {
    img.replaceWith(el("p", "anyfile-notebook-viewer__image", interpolate(copy.imageLoadFailed, {
      label: image.label,
      size: formatByteSize(decoded.bytes.byteLength),
    })));
  };

  const caption = el("figcaption", "anyfile-notebook-viewer__caption", captionText);
  figure.append(img, caption);
  return figure;
}

function createCellElement(cell: NotebookCell, title: string, copy: NotebookCopy, state: ImageRenderState): HTMLElement {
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
      for (const image of output.images) {
        children.push(createImageElement(image, copy, state));
      }
    }
  }
  return el("article", "anyfile-notebook-viewer__cell", ...children);
}

export function createNotebookView(fileName: string, document: NotebookDocument, locale: Locale) {
  const copy: NotebookCopy = selectMessages(locale, {
    en: {
      description: "Jupyter Notebook · code and HTML are not executed; SVG outputs are sanitized",
      cells: "Cells", code: "Code", markdown: "Markdown", raw: "Raw", images: "Images",
      kernel: "Kernel", language: "Language", format: "nbformat",
      limit: `Only the first ${MAX_RENDERED_CELLS} cells are rendered.`,
      cellTitle: "Cell {index}",
      empty: "This notebook has no cells.",
      imageCaption: "{label} image #{index} · {size}",
      svgSanitized: "{count} unsafe SVG item(s) removed",
      imageTooLarge: "{label} image ({size}) exceeds the display size limit.",
      imageBudget: "{label} image ({size}) skipped (notebook image display limit reached).",
      imageInvalid: "{label} image ({size}) could not be decoded safely.",
      imageLoadFailed: "{label} image ({size}) could not be rendered by the browser.",
    },
    "zh-CN": {
      description: "Jupyter Notebook · 不执行代码与 HTML；SVG 输出已安全清理",
      cells: "单元格", code: "代码", markdown: "Markdown", raw: "原始", images: "图片",
      kernel: "内核", language: "语言", format: "nbformat",
      limit: `仅渲染前 ${MAX_RENDERED_CELLS} 个单元格。`,
      cellTitle: "单元格 {index}",
      empty: "此 notebook 没有单元格。",
      imageCaption: "{label} 图片 #{index} · {size}",
      svgSanitized: "已移除 {count} 项不安全 SVG 内容",
      imageTooLarge: "{label} 图片（{size}）超过单图显示上限。",
      imageBudget: "{label} 图片（{size}）已跳过（已达图片显示数量或总大小上限）。",
      imageInvalid: "{label} 图片（{size}）无法安全解码。",
      imageLoadFailed: "{label} 图片（{size}）无法由浏览器渲染。",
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
    { label: copy.images, value: String(document.images.length) },
  ], { variant: "cards" }));

  for (const warning of document.warnings) shell.viewport.append(createNotice(warning, "warning"));

  const imageState: ImageRenderState = { renderedCount: 0, renderedBytes: 0, objectUrls: [] };

  if (document.cells.length === 0) {
    shell.viewport.append(createNotice(copy.empty, "info"));
  } else {
    const list = el("div", "anyfile-notebook-viewer__cells");
    document.cells.slice(0, MAX_RENDERED_CELLS).forEach((cell, index) => {
      list.append(createCellElement(cell, interpolate(copy.cellTitle, { index: index + 1 }), copy, imageState));
    });
    shell.viewport.append(list);
    if (document.cells.length > MAX_RENDERED_CELLS) shell.viewport.append(createNotice(copy.limit, "info"));
  }

  return {
    root: shell.root,
    dispose: () => {
      for (const url of imageState.objectUrls) URL.revokeObjectURL(url);
      imageState.objectUrls.length = 0;
      shell.dispose();
    },
  };
}

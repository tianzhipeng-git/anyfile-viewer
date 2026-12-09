import { selectMessages, type Locale } from "@anyfile/viewer-protocol";
import {
  createFilterInput,
  createInspectorShell,
  createKeyValueList,
  createSection,
  el,
  formatBytes,
  viewerTheme,
  type KeyValueItem,
} from "@anyfile/viewer-ui";

import type { DataFormat, DataValue } from "./values";

function copyFor(locale: Locale) {
  return selectMessages(locale, {
    "zh-CN": {
      summary: "概览", format: "格式", rootType: "根类型", entries: "条目", values: "值",
      filter: "筛选键与值", empty: "没有匹配的条目", expand: "展开全部", collapse: "收起全部",
      noValue: "（空）", map: "映射", array: "数组", string: "字符串", integer: "整数",
      float: "浮点数", boolean: "布尔", bytes: "二进制", timestamp: "时间", null: "空值",
      undefined: "未定义", bytesUnit: "字节",
    },
    en: {
      summary: "Overview", format: "Format", rootType: "Root type", entries: "Entries", values: "Values",
      filter: "Filter keys and values", empty: "No matching entries", expand: "Expand all", collapse: "Collapse all",
      noValue: "(empty)", map: "Map", array: "Array", string: "String", integer: "Integer",
      float: "Float", boolean: "Boolean", bytes: "Binary", timestamp: "Timestamp", null: "Null",
      undefined: "Undefined", bytesUnit: "bytes",
    },
  });
}

type Copy = ReturnType<typeof copyFor>;

const extraStyles = `
  .anyfile-sdb-viewer__tree { font-family: ${viewerTheme.fontMono}; font-size: 12.5px; padding: 4px 0 24px; }
  .anyfile-sdb-viewer__node { padding-inline-start: 16px; }
  .anyfile-sdb-viewer__row { display:flex; align-items:baseline; gap:6px; padding:2px 4px; border-radius:4px; }
  .anyfile-sdb-viewer__toggle { cursor:pointer; width:14px; display:inline-block; color:${viewerTheme.muted}; user-select:none; }
  .anyfile-sdb-viewer__key { color: ${viewerTheme.accent}; }
  .anyfile-sdb-viewer__type { color:${viewerTheme.muted}; font-size:11px; }
  .anyfile-sdb-viewer__value { overflow-wrap:anywhere; }
  .anyfile-sdb-viewer__count { color:${viewerTheme.muted}; }
  .anyfile-sdb-viewer__actions { display:flex; gap:8px; padding: 8px 0 12px; }
`;

function typeLabel(value: DataValue, copy: Copy): string {
  return copy[value.kind];
}

function hexPreview(bytes: Uint8Array): string {
  const head = bytes.subarray(0, 16);
  const hex = Array.from(head, (byte) => byte.toString(16).padStart(2, "0")).join(" ");
  return bytes.length > 16 ? `${hex} …` : hex;
}

function scalarText(value: DataValue, copy: Copy, locale: Locale): string {
  switch (value.kind) {
    case "string": return value.value;
    case "integer": return value.value.toString();
    case "float": return value.value.toString();
    case "boolean": return value.value ? "true" : "false";
    case "timestamp": return value.value.toISOString();
    case "bytes": return `${formatBytes(value.value.byteLength, locale)} · ${hexPreview(value.value)}`;
    case "null": return copy.noValue;
    case "undefined": return copy.undefined;
    default: return "";
  }
}

function keyText(key: DataValue): string {
  return key.kind === "string" ? key.value : key.kind === "integer" ? key.value.toString() : "?";
}

function childrenOf(value: DataValue): { key: DataValue | undefined; value: DataValue }[] {
  if (value.kind === "map") return value.entries.map((entry) => ({ key: entry.key, value: entry.value }));
  if (value.kind === "array") return value.items.map((item) => ({ key: undefined, value: item }));
  return [];
}

/** Renders one decoded value and its children into `parent`; returns whether anything is visible. */
function renderValue(
  keyLabel: string | undefined,
  value: DataValue,
  copy: Copy,
  locale: Locale,
  parent: HTMLElement,
  filter: string,
): boolean {
  const node = el("div", "anyfile-sdb-viewer__node");
  const row = el("div", "anyfile-sdb-viewer__row");
  const children = childrenOf(value);

  const selfMatch = filter === ""
    || (keyLabel?.toLowerCase().includes(filter) ?? false)
    || (children.length === 0 && scalarText(value, copy, locale).toLowerCase().includes(filter));

  const keyNode = keyLabel !== undefined ? el("span", "anyfile-sdb-viewer__key", `${keyLabel}:`) : undefined;
  const typeNode = el("span", "anyfile-sdb-viewer__type", typeLabel(value, copy));

  let matched = selfMatch;
  if (children.length > 0 || value.kind === "map" || value.kind === "array") {
    const toggle = el("span", "anyfile-sdb-viewer__toggle", "▾");
    row.append(toggle);
    if (keyNode) row.append(keyNode);
    row.append(typeNode, el("span", "anyfile-sdb-viewer__count", `{ ${children.length} }`));
    node.append(row);

    const childContainer = el("div");
    for (const child of children) {
      const childMatched = renderValue(
        child.key !== undefined ? keyText(child.key) : undefined,
        child.value,
        copy,
        locale,
        childContainer,
        filter,
      );
      matched = matched || childMatched;
    }
    if (!matched) return false;

    node.append(childContainer);
    let open = true;
    const applyOpen = () => {
      childContainer.hidden = !open;
      toggle.textContent = open ? "▾" : "▸";
    };
    applyOpen();
    toggle.addEventListener("click", () => {
      open = !open;
      applyOpen();
    });
  } else {
    row.append(el("span", "anyfile-sdb-viewer__toggle"));
    if (keyNode) row.append(keyNode);
    row.append(typeNode, el("span", "anyfile-sdb-viewer__value", scalarText(value, copy, locale) || copy.noValue));
    node.append(row);
    if (!selfMatch) return false;
  }

  parent.append(node);
  return true;
}

function countValues(value: DataValue): number {
  let count = 0;
  const walk = (node: DataValue) => {
    count += 1;
    for (const child of childrenOf(node)) walk(child.value);
  };
  walk(value);
  return count;
}

export function createSelfDescribingView(fileName: string, format: DataFormat, value: DataValue, locale: Locale) {
  const copy = copyFor(locale);
  const rootType = typeLabel(value, copy);
  const total = countValues(value);

  const overviewItems: KeyValueItem[] = [
    { label: copy.format, value: format.toUpperCase() },
    { label: copy.rootType, value: rootType },
    { label: copy.values, value: total.toLocaleString(locale) },
  ];
  if (value.kind === "map" || value.kind === "array") {
    overviewItems.push({ label: copy.entries, value: childrenOf(value).length.toLocaleString(locale) });
  }

  const shell = createInspectorShell({
    className: "anyfile-sdb-viewer",
    title: fileName,
    subtitle: `${format.toUpperCase()} · ${rootType}`,
    stats: [`${total.toLocaleString(locale)} ${copy.values}`],
    layout: "split",
    extraStyles,
  });

  shell.sidebar!.append(
    createKeyValueList(overviewItems),
    createSection(copy.summary, el("p", "anyfile-inspector__muted", `${copy.format}: ${format.toUpperCase()} · ${copy.rootType}: ${rootType}`), { headingLevel: 3 }),
  );

  const tree = el("div", "anyfile-sdb-viewer__tree");
  const emptyHint = el("p", { className: "anyfile-inspector__muted", hidden: true }, copy.empty);

  const render = (filter: string) => {
    tree.replaceChildren();
    const container = el("div");
    const visible = renderValue(undefined, value, copy, locale, container, filter.toLowerCase());
    if (visible) tree.append(container);
    emptyHint.hidden = visible;
  };

  const filter = createFilterInput({
    placeholder: copy.filter,
    dataset: { sdbFilter: "" },
    onInput: (next) => render(next),
  });

  const actions = el("div", "anyfile-sdb-viewer__actions");
  const expandBtn = el("button", { className: "anyfile-inspector__btn", attrs: { type: "button" }, dataset: { sdbExpand: "" } }, copy.expand);
  const collapseBtn = el("button", { className: "anyfile-inspector__btn", attrs: { type: "button" }, dataset: { sdbCollapse: "" } }, copy.collapse);
  actions.append(expandBtn, collapseBtn);

  expandBtn.addEventListener("click", () => {
    tree.querySelectorAll<HTMLElement>(".anyfile-sdb-viewer__node > div:last-child").forEach((c) => { c.hidden = false; });
    tree.querySelectorAll<HTMLElement>(".anyfile-sdb-viewer__toggle").forEach((t) => { if (t.textContent === "▸") t.textContent = "▾"; });
  });
  collapseBtn.addEventListener("click", () => {
    const nodes = tree.querySelectorAll<HTMLElement>(".anyfile-sdb-viewer__node");
    nodes.forEach((node, index) => {
      if (index === 0) return;
      const child = node.lastElementChild as HTMLElement | null;
      if (child) child.hidden = true;
      const toggle = node.firstElementChild?.firstElementChild as HTMLElement | null;
      if (toggle && toggle.classList.contains("anyfile-sdb-viewer__toggle")) toggle.textContent = "▸";
    });
  });

  shell.header.append(filter.input, actions);
  shell.viewport.append(tree, emptyHint);
  shell.onDispose(() => filter.dispose());

  render("");
  return { root: shell.root, dispose: () => shell.dispose() };
}

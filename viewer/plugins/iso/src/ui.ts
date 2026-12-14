import { selectMessages, type Locale } from "@anyfile/viewer-protocol";
import {
  createDataTable,
  createFilterInput,
  createInspectorShell,
  createKeyValueList,
  createSection,
  createNotice,
  el,
  formatBytes,
  viewerTheme,
  type KeyValueItem,
} from "@anyfile/viewer-ui";

import type { IsoEntry, IsoImage } from "./iso9660";

export interface IsoViewOptions {
  readonly image: IsoImage;
  readonly fileName: string;
  readonly locale: Locale;
}

export interface IsoView {
  readonly root: HTMLElement;
  dispose(): void;
}

function copyFor(locale: Locale) {
  return selectMessages(locale, {
    en: {
      volume: "Volume", files: "Files", directories: "Directories", entries: "entries",
      filter: "Filter by name or path", empty: "This image contains no files.",
      noMatches: "No entries match the filter.",
      name: "Name", path: "Path", size: "Size", modified: "Modified", type: "Type",
      file: "File", directory: "Directory", hidden: "hidden",
      label: "Volume label", system: "System identifier", volumeSet: "Volume set",
      publisher: "Publisher", preparer: "Data preparer", application: "Application",
      blockSize: "Block size", blocks: "Blocks", capacity: "Capacity", imageSize: "Image file size",
      joliet: "Joliet names", created: "Created", modifiedVolume: "Modified",
      yes: "Yes", no: "No", truncatedTree: "The listing was truncated at the safety limit.",
      contents: "Directory contents",
    },
    "zh-CN": {
      volume: "卷信息", files: "文件", directories: "目录", entries: "条目",
      filter: "按名称或路径筛选", empty: "该镜像不包含任何文件。",
      noMatches: "没有匹配筛选条件的条目。",
      name: "名称", path: "路径", size: "大小", modified: "修改时间", type: "类型",
      file: "文件", directory: "目录", hidden: "隐藏",
      label: "卷标", system: "系统标识", volumeSet: "卷集",
      publisher: "发布者", preparer: "数据准备者", application: "应用程序",
      blockSize: "块大小", blocks: "块数", capacity: "容量", imageSize: "镜像文件大小",
      joliet: "Joliet 名称", created: "创建时间", modifiedVolume: "修改时间",
      yes: "是", no: "否", truncatedTree: "条目列表在安全上限处被截断。",
      contents: "目录内容",
    },
  });
}


const extraStyles = `
  .anyfile-iso-viewer .anyfile-inspector__section { max-width:1100px; margin-inline:auto; }
  .anyfile-iso-viewer__name { display:inline-flex; align-items:center; gap:6px; }
  .anyfile-iso-viewer__badge {
    display:inline-flex; align-items:center; justify-content:center;
    min-width:16px; height:16px; border-radius:4px; font-size:11px; font-weight:600;
    background:${viewerTheme.surface}; color:${viewerTheme.muted}; border:1px solid ${viewerTheme.border};
  }
  .anyfile-iso-viewer__badge--dir { color:${viewerTheme.accent}; border-color:${viewerTheme.accent}; }
`;

function dateText(date: Date | undefined, locale: Locale) {
  if (!date) return "";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(date);
}

function sortEntries(entries: readonly IsoEntry[]): IsoEntry[] {
  return [...entries].sort((a, b) => {
    if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
    return a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" });
  });
}

export function createIsoView(options: IsoViewOptions): IsoView {
  const { image, fileName, locale } = options;
  const copy = copyFor(locale);
  const { volume, entries } = image;
  const fileCount = entries.filter((entry) => entry.type === "file").length;
  const dirCount = entries.filter((entry) => entry.type === "directory").length;

  const shell = createInspectorShell({
    className: "anyfile-iso-viewer",
    title: fileName,
    subtitle: volume.volumeLabel || undefined,
    stats: [`${copy.files}: ${fileCount}`, `${copy.directories}: ${dirCount}`],
    extraStyles,
  });

  const volumeItems: KeyValueItem[] = [
    { label: copy.label, value: volume.volumeLabel, hidden: !volume.volumeLabel },
    { label: copy.system, value: volume.systemIdentifier, hidden: !volume.systemIdentifier },
    { label: copy.volumeSet, value: volume.volumeSetIdentifier, hidden: !volume.volumeSetIdentifier },
    { label: copy.publisher, value: volume.publisher, hidden: !volume.publisher },
    { label: copy.preparer, value: volume.dataPreparer, hidden: !volume.dataPreparer },
    { label: copy.application, value: volume.applicationIdentifier, hidden: !volume.applicationIdentifier },
    { label: copy.joliet, value: volume.joliet ? copy.yes : copy.no },
    { label: copy.blockSize, value: `${volume.blockSize.toLocaleString(locale)} B` },
    { label: copy.blocks, value: volume.blockCount.toLocaleString(locale) },
    { label: copy.capacity, value: formatBytes(volume.totalBytes, locale) },
    { label: copy.imageSize, value: formatBytes(volume.sizeBytes, locale) },
    { label: copy.created, value: dateText(volume.creationDate, locale), hidden: !volume.creationDate },
    { label: copy.modifiedVolume, value: dateText(volume.modificationDate, locale), hidden: !volume.modificationDate },
  ].filter((item) => !item.hidden);

  const table = createDataTable({
    columns: [
      { label: copy.name, width: "46%", sortable: false },
      { label: copy.type, width: "96px", nowrap: true },
      { label: copy.size, width: "120px", align: "end", mono: true, nowrap: true },
      { label: copy.modified, width: "180px", nowrap: true },
    ],
    emptyMessage: copy.empty,
    stickyHeader: true,
    ariaLabel: copy.contents,
  });

  const all = sortEntries(entries);
  const buildRows = (list: readonly IsoEntry[]) => list.map((entry) => {
    const badge = el("span", entry.type === "directory" ? "anyfile-iso-viewer__badge anyfile-iso-viewer__badge--dir" : "anyfile-iso-viewer__badge",
      entry.type === "directory" ? "D" : "F");
    const nameCell = el("div", "anyfile-iso-viewer__name", badge,
      el("span", entry.hidden ? "anyfile-inspector__muted" : undefined, entry.path));
    return {
      cells: [
        nameCell,
        entry.type === "directory" ? copy.directory : copy.file,
        entry.type === "directory" ? "—" : formatBytes(entry.size, locale),
        dateText(entry.modified, locale),
      ] as const,
      dataset: { path: entry.path },
    };
  });

  const renderTable = (query: string) => {
    const needle = query.trim().toLowerCase();
    const filtered = needle ? all.filter((entry) => entry.path.toLowerCase().includes(needle)) : all;
    table.setRows(buildRows(filtered), {
      emptyMessage: all.length === 0 ? copy.empty : copy.noMatches,
    });
  };

  renderTable("");

  const filter = createFilterInput({
    placeholder: copy.filter,
    onInput: (query) => renderTable(query),
  });
  shell.toolbar.append(filter.input);

  const body: HTMLElement[] = [
    createSection(copy.volume, createKeyValueList(volumeItems)),
    createSection(copy.contents, table.element),
  ];
  if (entries.length === 0) body.push(createNotice(copy.empty, "info"));
  shell.viewport.replaceChildren(...body);

  return {
    root: shell.root,
    dispose() {
      filter.dispose();
      table.dispose();
      shell.dispose();
    },
  };
}

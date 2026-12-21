import { selectMessages, type Locale } from "@anyfile/viewer-protocol";
import {
  createDataTable,
  createFilterInput,
  createInspectorShell,
  createNotice,
  createSection,
  createTabBar,
  el,
  formatBytes,
} from "@anyfile/viewer-ui";

import { cardValueText } from "./cards";
import type { FitsDocument, FitsHdu } from "./model";
import { createImagePanel } from "./ui-image";
import { createTablePanel } from "./ui-table";

type ViewTab = "overview" | "header" | "image" | "table";

const extraStyles = `
  .anyfile-fits-viewer__search { margin-inline-start:auto; max-width:260px; }
  .anyfile-fits-viewer__hdu { height:28px; border:1px solid var(--viewer-border,#ddd); border-radius:7px; background:var(--viewer-background,#fff); color:inherit; font:inherit; padding:0 6px; }
  .anyfile-fits-viewer__image { display:flex; min-height:0; flex-direction:column; gap:8px; }
  .anyfile-fits-viewer__image-controls { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
  .anyfile-fits-viewer__image-controls button { min-width:32px; height:30px; border:1px solid var(--viewer-border,#ddd); border-radius:7px; background:var(--viewer-background,#fff); color:inherit; font:inherit; padding:0 8px; }
  .anyfile-fits-viewer__image-zoom { display:inline-block; width:48px; text-align:center; font-variant-numeric:tabular-nums; }
  .anyfile-fits-viewer__image-canvas { position:relative; min-height:240px; height:54vh; overflow:hidden; overscroll-behavior:contain; background:repeating-conic-gradient(#e7e9ec 0 25%,#f7f8f9 0 50%) 50%/20px 20px; touch-action:none; cursor:grab; user-select:none; }
  .anyfile-fits-viewer__image-canvas[data-dragging=true] { cursor:grabbing; }
  .anyfile-fits-viewer__image-canvas canvas { display:block; width:100%; height:100%; }
  .anyfile-fits-viewer__stats { display:flex; flex-wrap:wrap; gap:6px 16px; font-size:12px; color:color-mix(in srgb,var(--viewer-foreground,#111) 70%,transparent); }
  .anyfile-fits-viewer__wcs h3 { margin:12px 0 6px; font-size:13px; }
`;

export interface FitsView {
  readonly root: HTMLElement;
  dispose(): void;
}

export function createFitsView(file: File, fitsDocument: FitsDocument, locale: Locale, signal: AbortSignal): FitsView {
  const copy = selectMessages(locale, {
    en: {
      subtitle: "FITS astronomy data · read only",
      tabOverview: "Overview", tabHeader: "Header", tabImage: "Image", tabTable: "Table",
      filterPlaceholder: "Filter header cards or table rows…", filterLabel: "Filter FITS content",
      hdu: "HDU", hduLabel: "Select HDU (header data unit)",
      overviewTitle: "Header data units",
      colIndex: "HDU", colKind: "Type", colName: "Extension", colDims: "Shape", colBitpix: "BITPIX",
      colBytes: "Data size", colOffset: "Header offset",
      noHeader: "This HDU has no header cards.",
      headerTitle: (index: number) => `Header cards · HDU ${index}`,
      keyword: "Keyword", value: "Value", comment: "Comment",
      imageTitle: (index: number) => `Image · HDU ${index}`,
      tableTitle: (index: number) => `Table · HDU ${index}`,
    },
    "zh-CN": {
      subtitle: "FITS 天文数据 · 只读",
      tabOverview: "概览", tabHeader: "头信息", tabImage: "图像", tabTable: "数据表",
      filterPlaceholder: "筛选头信息卡片或数据表行…", filterLabel: "筛选 FITS 内容",
      hdu: "HDU", hduLabel: "选择 HDU（头数据单元）",
      overviewTitle: "头数据单元（HDU）",
      colIndex: "HDU", colKind: "类型", colName: "扩展名", colDims: "维度", colBitpix: "BITPIX",
      colBytes: "数据大小", colOffset: "头偏移",
      noHeader: "该 HDU 没有头信息卡片。",
      headerTitle: (index: number) => `头信息卡片 · HDU ${index}`,
      keyword: "关键字", value: "值", comment: "注释",
      imageTitle: (index: number) => `图像 · HDU ${index}`,
      tableTitle: (index: number) => `数据表 · HDU ${index}`,
    },
  });

  const shell = createInspectorShell({
    className: "anyfile-fits-viewer",
    title: file.name,
    subtitle: copy.subtitle,
    stats: [
      `${fitsDocument.hdus.length} HDUs`,
      ...(fitsDocument.hdus.some((hdu) => hdu.image) ? ["Image"] : []),
      ...(fitsDocument.hdus.some((hdu) => hdu.table) ? ["Table"] : []),
      formatBytes(fitsDocument.fileSize, locale),
    ],
    extraStyles,
  });

  const hasImage = fitsDocument.hdus.some((hdu) => hdu.image);
  const hasTable = fitsDocument.hdus.some((hdu) => hdu.table);
  const tabItems: { id: ViewTab; label: string }[] = [
    { id: "overview", label: copy.tabOverview },
    { id: "header", label: copy.tabHeader },
    ...(hasImage ? [{ id: "image" as const, label: copy.tabImage }] : []),
    ...(hasTable ? [{ id: "table" as const, label: copy.tabTable }] : []),
  ];

  let selectedHdu = Math.max(0, fitsDocument.hdus.findIndex((hdu) => hdu.image ?? hdu.table));
  let activeTab: ViewTab = hasImage ? "image" : "overview";
  let filterQuery = "";
  let tablePage = 0;
  let disposed = false;

  const hduSelect = document.createElement("select");
  hduSelect.className = "anyfile-fits-viewer__hdu";
  hduSelect.setAttribute("aria-label", copy.hduLabel);
  for (const hdu of fitsDocument.hdus) {
    const option = document.createElement("option");
    option.value = String(hdu.summary.index);
    option.textContent = `#${hdu.summary.index} ${hdu.summary.label}`;
    hduSelect.append(option);
  }
  hduSelect.value = String(selectedHdu);
  hduSelect.hidden = fitsDocument.hdus.length <= 1;
  const hduLabel = el("label", "anyfile-inspector__muted", copy.hdu, " ", hduSelect);
  shell.toolbar.append(hduLabel);

  const tabs = createTabBar<ViewTab>({
    items: tabItems,
    activeId: activeTab,
    onChange: (id) => {
      activeTab = id;
      render();
    },
  });
  shell.toolbar.append(tabs.element);

  const filter = createFilterInput({
    placeholder: copy.filterPlaceholder,
    ariaLabel: copy.filterLabel,
    className: "anyfile-fits-viewer__search",
    onInput: (query) => {
      filterQuery = query;
      render();
    },
  });
  shell.toolbar.append(filter.input);

  let panelDispose: (() => void) | undefined;
  const disposePanel = () => {
    panelDispose?.();
    panelDispose = undefined;
  };

  hduSelect.addEventListener("change", () => {
    selectedHdu = Number(hduSelect.value);
    tablePage = 0;
    render();
  });

  shell.onDispose(() => {
    disposePanel();
    tabs.dispose();
    filter.dispose();
    hduSelect.remove();
  });

  function render(): void {
    disposePanel();
    shell.viewport.replaceChildren();
    const hdu = fitsDocument.hdus[selectedHdu] ?? fitsDocument.hdus[0];
    if (!hdu) return;
    if (activeTab === "overview") renderOverview();
    else if (activeTab === "image" && hdu.image) renderImage(hdu);
    else if (activeTab === "table" && hdu.table) renderTable(hdu);
    else renderHeader(hdu);
  }

  function renderOverview(): void {
    const rows = fitsDocument.hdus.map((hdu) => [
      `#${hdu.summary.index}`,
      hdu.summary.kind,
      hdu.summary.extname ?? "—",
      hdu.summary.axes.length > 0 ? hdu.summary.axes.join(" × ") : "—",
      hdu.summary.bitpix ? String(hdu.summary.bitpix) : "—",
      formatBytes(hdu.summary.dataBytes, locale),
      `0x${hdu.summary.headerOffset.toString(16)}`,
    ] as const).filter((row) => !filterQuery || row.some((cell) => cell.toLowerCase().includes(filterQuery)));
    const table = createDataTable({
      columns: [
        { label: copy.colIndex }, { label: copy.colKind }, { label: copy.colName },
        { label: copy.colDims, mono: true }, { label: copy.colBitpix, mono: true },
        { label: copy.colBytes, align: "end", mono: true }, { label: copy.colOffset, mono: true },
      ],
      rows,
      stickyHeader: false,
      bordered: true,
    });
    shell.viewport.append(createSection(copy.overviewTitle, table.element));
    for (const notice of fitsDocument.notices) shell.viewport.append(createNotice(notice, "warning"));
  }

  function renderHeader(hdu: FitsHdu): void {
    const rows = hdu.header.cards
      .filter((card) => card.keyword !== "END")
      .map((card) => [card.keyword || "(blank)", cardValueText(card), card.comment ?? ""] as const)
      .filter((row) => !filterQuery || row.some((cell) => cell.toLowerCase().includes(filterQuery)));
    if (rows.length === 0) {
      shell.viewport.append(createSection(copy.headerTitle(hdu.summary.index), el("p", "anyfile-inspector__muted", copy.noHeader)));
      return;
    }
    const table = createDataTable({
      columns: [{ label: copy.keyword, mono: true }, { label: copy.value, mono: true }, { label: copy.comment }],
      rows,
      stickyHeader: false,
      bordered: true,
    });
    shell.viewport.append(createSection(copy.headerTitle(hdu.summary.index), table.element));
  }

  function renderImage(hdu: FitsHdu): void {
    const panel = createImagePanel(file, hdu, locale, signal);
    panelDispose = () => panel.dispose();
    shell.viewport.append(createSection(copy.imageTitle(hdu.summary.index), panel.element));
  }

  function renderTable(hdu: FitsHdu): void {
    const panel = createTablePanel(file, hdu, locale, signal, {
      page: tablePage,
      filterQuery,
      onPageChange: (page) => {
        tablePage = page;
        render();
      },
    });
    panelDispose = () => panel.dispose();
    shell.viewport.append(createSection(copy.tableTitle(hdu.summary.index), panel.element));
  }

  render();
  return {
    root: shell.root,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      disposePanel();
      shell.dispose();
    },
  };
}

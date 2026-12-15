import {
  ViewerError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
  abortError,
} from "@anyfile/viewer-protocol";
import { createPagedTableViewer, type TableViewerPage } from "@anyfile/viewer-ui";

import { captureExcelSheet } from "./capture";
import { openExcelSession, type ExcelPageData, type ExcelSession } from "./excel-client";
import { excelManifest } from "./manifest";
import { MAX_COLUMNS, MAX_FILE_BYTES, columnLabel, type SheetMetrics } from "./workbook";

const PAGE_SIZE = 100;

type ExcelCopy = {
  chooseSheet: string;
  previous: string;
  next: string;
  emptyWorkbook: string;
  emptySheet: string;
  emptySheetMeta: (name: string) => string;
  sheetRows: (first: number, last: number, rows: number, truncated: boolean) => string;
  tooLarge: string;
  invalid: string;
  damaged: string;
  openFailed: string;
  reading: string;
  parsing: string;
  ready: string;
};

function getCopy(locale: OpenViewerContext["locale"]): ExcelCopy {
  return selectMessages(locale, {
    en: {
      chooseSheet: "Choose worksheet",
      previous: "Previous",
      next: "Next",
      emptyWorkbook: "The workbook contains no worksheets.",
      emptySheet: "This worksheet has no displayable cells.",
      emptySheetMeta: (name) => `${name} · Empty worksheet`,
      sheetRows: (first, last, rows, truncated) =>
        `${first}–${last} / ${rows} rows${truncated ? ` · Showing the first ${MAX_COLUMNS} columns` : ""}`,
      tooLarge: "The Excel workbook exceeds the browser-safe resource limit.",
      invalid: "The file is not a valid XLSX/XLSM workbook.",
      damaged: "The Excel workbook is damaged or contains unsupported content.",
      openFailed: "Unable to open the Excel workbook.",
      reading: "Reading the Excel workbook…",
      parsing: "Parsing worksheets…",
      ready: "Excel workbook opened",
    },
    "zh-CN": {
      chooseSheet: "选择工作表",
      previous: "上一页",
      next: "下一页",
      emptyWorkbook: "工作簿中没有工作表。",
      emptySheet: "这个工作表没有可显示的单元格。",
      emptySheetMeta: (name) => `${name} · 空工作表`,
      sheetRows: (first, last, rows, truncated) =>
        `${first}–${last} / ${rows} 行${truncated ? ` · 仅显示前 ${MAX_COLUMNS} 列` : ""}`,
      tooLarge: "Excel 工作簿超过浏览器安全资源上限。",
      invalid: "文件内容不是有效的 XLSX/XLSM 工作簿。",
      damaged: "Excel 工作簿已损坏或包含不支持的内容。",
      openFailed: "无法打开 Excel 工作簿。",
      reading: "正在读取 Excel 工作簿…",
      parsing: "正在解析工作表…",
      ready: "Excel 工作簿已打开",
    },
  });
}

function formatPage(metrics: SheetMetrics, page: ExcelPageData, copy: ExcelCopy): TableViewerPage {
  return {
    columns: Array.from({ length: metrics.columnCount }, (_, index) => ({ label: columnLabel(index + 1) })),
    rows: page.rows,
    rowOffset: page.rowOffset,
    hasMore: page.rowOffset + page.rows.length < metrics.rowCount,
    meta:
      metrics.rowCount === 0
        ? copy.emptySheetMeta(metrics.name)
        : copy.sheetRows(
            page.rowOffset + 1,
            page.rowOffset + page.rows.length,
            metrics.rowCount,
            metrics.actualColumnCount > MAX_COLUMNS,
          ),
    emptyMessage: copy.emptySheet,
  };
}

function createWorkbookViewer(
  fileName: string,
  session: ExcelSession,
  signal: AbortSignal,
  locale: string,
  copy: ExcelCopy,
) {
  return createPagedTableViewer({
    className: "anyfile-excel-viewer",
    fileName,
    options: session.sheets.map((sheet, index) => ({ id: String(index), label: sheet.name })),
    selectorLabel: copy.chooseSheet,
    selectorDataAttribute: "sheet",
    previousLabel: copy.previous,
    nextLabel: copy.next,
    queryFailedMessage: copy.openFailed,
    signal,
    loadPage(sheetId, requestedPage): TableViewerPage | Promise<TableViewerPage> {
      const sheetIndex = Number(sheetId);
      const metrics = session.sheets[sheetIndex];
      if (!metrics) {
        return {
          columns: [],
          rows: [],
          rowOffset: 0,
          hasMore: false,
          meta: "0",
          emptyMessage: copy.emptyWorkbook,
        };
      }
      const pageOrPromise = session.getPage(sheetIndex, requestedPage, PAGE_SIZE, locale);
      if (pageOrPromise instanceof Promise) {
        return pageOrPromise.then((page) => formatPage(metrics, page, copy));
      }
      return formatPage(metrics, pageOrPromise, copy);
    },
  });
}

async function openExcel(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, reportProgress, reportPreview, signal } = context;
  const copy = getCopy(context.locale);
  let disposed = false;
  let parsed = false;
  let session: ExcelSession | undefined;
  let view: Awaited<ReturnType<typeof createWorkbookViewer>> | undefined;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    view?.dispose();
    session?.dispose();
  };

  try {
    if (signal.aborted) throw abortError();
    if (file.size > MAX_FILE_BYTES) {
      throw new ViewerError("resource-limit", copy.tooLarge);
    }
    reportProgress({ stage: "reading", message: copy.reading, loaded: 0, total: file.size });
    session = await openExcelSession(file, signal, copy);
    if (signal.aborted) throw abortError();
    reportProgress({ stage: "parsing", message: copy.parsing, loaded: file.size, total: file.size });
    parsed = true;
    view = await createWorkbookViewer(file.name, session, signal, context.locale, copy);
    if (signal.aborted) throw abortError();
    container.append(view.root);
    signal.addEventListener("abort", dispose, { once: true });
    reportProgress({ stage: "ready", message: copy.ready });
    reportPreview?.({ outcome: "success", kind: "structure" });
    return {
      dispose,
      captureImage(options) {
        if (disposed || !session) return Promise.reject(new ViewerError("open-failed", "Excel viewer has been disposed."));
        return captureExcelSheet(session, context.locale, copy.emptySheet, options, signal, () => disposed);
      },
    };
  } catch (error) {
    dispose();
    if (error instanceof ViewerError || (error instanceof DOMException && error.name === "AbortError")) throw error;
    throw new ViewerError(parsed ? "open-failed" : "invalid-file", parsed ? copy.openFailed : copy.damaged, {
      cause: error,
    });
  }
}

export const excelViewer: FileViewerPlugin = {
  manifest: excelManifest,
  open: openExcel,
};

export { excelManifest } from "./manifest";

import { AgentError, ViewerError, abortError, type CaptureImageOptions } from "@anyfile/viewer-protocol";
import {
  captureDomElementToPng,
  validateCaptureOptions,
} from "@anyfile/viewer-rendering/capture";
import type { ExcelSession } from "./excel-client";
import { columnLabel, type SheetMetrics } from "./workbook";

const CAPTURE_MAX_ROWS = 40;
const CAPTURE_MAX_COLS = 16;
const CAPTURE_WIDTH = 1024;
const CAPTURE_HEIGHT = 768;

const CAPTURE_STYLES = `
  .anyfile-excel-capture { box-sizing:border-box; padding:16px; background:#fff; color:#111827; font-family:system-ui,sans-serif; font-size:12px; }
  .anyfile-excel-capture h2 { margin:0 0 10px; font-size:15px; font-weight:600; }
  .anyfile-excel-capture table { border-collapse:collapse; width:100%; table-layout:auto; }
  .anyfile-excel-capture th, .anyfile-excel-capture td { border:1px solid #d1d5db; padding:4px 8px; text-align:left; white-space:nowrap; max-width:220px; overflow:hidden; text-overflow:ellipsis; }
  .anyfile-excel-capture th { background:#f3f4f6; font-weight:600; }
  .anyfile-excel-capture .row-num { background:#f9fafb; color:#6b7280; text-align:right; width:36px; }
  .anyfile-excel-capture .empty { color:#6b7280; font-style:italic; }
`;

export function resolveExcelCaptureSheet(sheets: readonly SheetMetrics[], target: string | undefined): number {
  const trimmed = target?.trim() ?? "";
  if (!trimmed) {
    if (sheets.length < 1) {
      throw new AgentError("target-not-found", "Workbook contains no worksheets.");
    }
    return 0;
  }
  if (trimmed.startsWith("sheet:")) {
    const rest = trimmed.slice("sheet:".length);
    try {
      const decoded = decodeURIComponent(rest);
      const byDecoded = sheets.findIndex((sheet) => sheet.name === decoded);
      if (byDecoded >= 0) return byDecoded;
    } catch {
      // Fall through to raw name or index lookup.
    }
    const byRaw = sheets.findIndex((sheet) => sheet.name === rest);
    if (byRaw >= 0) return byRaw;
    if (/^[1-9]\d*$/.test(rest)) {
      const index = Number(rest);
      if (index >= 1 && index <= sheets.length) return index - 1;
    }
    throw new AgentError("target-not-found", `Worksheet target "${target}" not found.`);
  }
  const match = /^(?:page:)?([1-9]\d*)$/.exec(trimmed);
  const index = Number(match?.[1] ?? Number.NaN);
  if (index >= 1 && index <= sheets.length) return index - 1;
  throw new AgentError("target-not-found", `Unknown spreadsheet target "${target}".`);
}

export async function captureExcelSheet(
  session: ExcelSession,
  locale: string,
  emptySheetMessage: string,
  options: CaptureImageOptions,
  openSignal: AbortSignal,
  disposed: () => boolean,
): Promise<Blob> {
  validateCaptureOptions(options, openSignal, disposed(), "Excel viewer");
  const sheetIndex = resolveExcelCaptureSheet(session.sheets, options.target);
  const metrics = session.sheets[sheetIndex]!;
  const page = await session.getPage(sheetIndex, 0, CAPTURE_MAX_ROWS, locale);
  if (options.signal?.aborted) throw abortError();
  if (disposed() || openSignal.aborted) {
    throw new ViewerError("open-failed", "Excel viewer has been disposed.");
  }

  const container = document.createElement("div");
  container.className = "anyfile-excel-capture";
  const heading = document.createElement("h2");
  heading.textContent = metrics.name;
  container.append(heading);

  const colCount = Math.min(metrics.columnCount, CAPTURE_MAX_COLS);
  if (page.rows.length === 0 || colCount === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = emptySheetMessage;
    container.append(empty);
  } else {
    const table = document.createElement("table");
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    const corner = document.createElement("th");
    corner.className = "row-num";
    corner.textContent = "#";
    headRow.append(corner);
    for (let c = 0; c < colCount; c += 1) {
      const th = document.createElement("th");
      th.textContent = columnLabel(c + 1);
      headRow.append(th);
    }
    thead.append(headRow);
    table.append(thead);

    const tbody = document.createElement("tbody");
    for (let r = 0; r < page.rows.length; r += 1) {
      const row = page.rows[r]!;
      const tr = document.createElement("tr");
      const num = document.createElement("td");
      num.className = "row-num";
      num.textContent = String(page.rowOffset + r + 1);
      tr.append(num);
      for (let c = 0; c < colCount; c += 1) {
        const td = document.createElement("td");
        td.textContent = row[c] ?? "";
        tr.append(td);
      }
      tbody.append(tr);
    }
    table.append(tbody);
    container.append(table);
  }

  const natW = Math.max(CAPTURE_WIDTH, Math.min(1600, 64 + colCount * 110));
  const natH = Math.max(CAPTURE_HEIGHT, Math.min(1400, 96 + Math.max(1, page.rows.length) * 26));
  return await captureDomElementToPng(container, {
    styleText: CAPTURE_STYLES,
    natW,
    natH,
    options,
    openSignal,
    disposed,
    label: "Excel worksheet",
    clone: false,
  });
}

import { selectMessages, type Locale } from "@anyfile/viewer-protocol";
import { createDataTable, createNotice, createPager, el } from "@anyfile/viewer-ui";

import type { FitsHdu } from "./model";
import { readTableRows, tableColumnLabels } from "./table";

const TABLE_PAGE_ROWS = 100;

export interface FitsTablePanel {
  readonly element: HTMLElement;
  dispose(): void;
}

/** Table tab body: a paged view of a BINTABLE/TABLE HDU's rows, read on demand. */
export function createTablePanel(
  file: File, hdu: FitsHdu, locale: Locale, signal: AbortSignal,
  options: { readonly page: number; readonly filterQuery: string; readonly onPageChange: (page: number) => void },
): FitsTablePanel {
  const copy = selectMessages(locale, {
    en: {
      noRows: "This table has no rows.", row: "Row", previous: "Previous", next: "Next",
      page: (page: number, pages: number) => `Page ${page} / ${pages}`,
      error: "The table rows could not be decoded.",
      empty: "No rows on this page match the filter.",
    },
    "zh-CN": {
      noRows: "该数据表没有行。", row: "行", previous: "上一页", next: "下一页",
      page: (page: number, pages: number) => `第 ${page} / ${pages} 页`,
      error: "无法解码该数据表的行。",
      empty: "本页没有匹配筛选条件的行。",
    },
  });

  const table = hdu.table!;
  const pageSize = TABLE_PAGE_ROWS;
  const pages = Math.max(1, Math.ceil(table.rowCount / pageSize));
  const page = Math.min(options.page, pages - 1);
  const filterQuery = options.filterQuery;
  let token = 0;
  let disposed = false;

  const element = el("div", "anyfile-fits-viewer__table");
  const tableEl = createDataTable({
    columns: [{ label: copy.row, align: "end", mono: true }, ...tableColumnLabels(hdu).map((label) => ({ label, mono: true }))],
    rows: [],
    stickyHeader: false,
    bordered: true,
    emptyMessage: copy.noRows,
  });
  const pager = createPager({
    previousLabel: copy.previous,
    nextLabel: copy.next,
    onPageChange: (next) => options.onPageChange(next),
  });
  const status = el("div");
  element.append(tableEl.element, pager.element, status);
  pager.element.hidden = pages <= 1;

  async function load() {
    const current = ++token;
    pager.update({ page, pageSize, total: table.rowCount });
    pager.meta.textContent = copy.page(page + 1, pages);
    try {
      const rows = await readTableRows(file, signal, hdu, page * pageSize, pageSize);
      if (disposed || current !== token) return;
      const shown = rows
        .map((row) => [String(row.index), ...row.cells] as const)
        .filter((row) => !filterQuery || row.some((cell) => cell.toLowerCase().includes(filterQuery)));
      tableEl.setRows(shown as unknown as string[][], { emptyMessage: filterQuery ? copy.empty : copy.noRows });
    } catch {
      if (disposed || current !== token) return;
      status.replaceChildren(createNotice(copy.error, "danger"));
    }
  }

  void load();

  return {
    element,
    dispose() {
      if (disposed) return;
      disposed = true;
      token += 1;
      tableEl.dispose();
      pager.dispose();
    },
  };
}

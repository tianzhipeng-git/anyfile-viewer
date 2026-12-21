import { afterEach, describe, expect, it, vi } from "vitest";

import { createPagedTableViewer, type TableViewerPage } from "./index";

const roots: HTMLElement[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) root.remove();
});

function page(value: string, rowOffset: number, hasMore: boolean): TableViewerPage {
  return {
    columns: [{ label: "name", type: "TEXT" }],
    rows: [[value]],
    rowOffset,
    hasMore,
    meta: `${rowOffset + 1}`,
    emptyMessage: "Empty",
  };
}

describe("paged table viewer", () => {
  it("owns shared rendering, pagination, selection, and disposal", async () => {
    const loadPage = vi.fn(async (optionId: string, pageIndex: number) =>
      page(`${optionId}-${pageIndex}`, pageIndex * 100, pageIndex === 0)
    );
    const view = await createPagedTableViewer({
      className: "example-viewer",
      fileName: "example.db",
      options: [{ id: "people", label: "People" }, { id: "orders", label: "Orders" }],
      selectorLabel: "Choose table",
      selectorDataAttribute: "table",
      previousLabel: "Previous",
      nextLabel: "Next",
      queryFailedMessage: "Query failed",
      signal: new AbortController().signal,
      loadPage,
    });
    document.body.append(view.root);
    roots.push(view.root);

    expect(view.root.classList.contains("anyfile-table-viewer")).toBe(true);
    expect(view.root.textContent).toContain("people-0");
    expect(view.root.textContent).toContain("TEXT");

    view.root.querySelector<HTMLButtonElement>("[data-next]")!.click();
    await vi.waitFor(() => expect(view.root.textContent).toContain("people-1"));
    expect(view.root.querySelector("tbody th")?.textContent).toBe("101");

    const select = view.root.querySelector<HTMLSelectElement>("[data-table]")!;
    select.value = "orders";
    select.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(view.root.textContent).toContain("orders-0"));
    expect(loadPage).toHaveBeenLastCalledWith("orders", 0);

    view.dispose();
    view.dispose();
    expect(document.body.contains(view.root)).toBe(false);
  });

  it("shows a scoped alert when a later page fails", async () => {
    const loadPage = vi.fn(async (_optionId: string, pageIndex: number) => {
      if (pageIndex > 0) throw new Error("database details");
      return page("first", 0, true);
    });
    const view = await createPagedTableViewer({
      className: "example-viewer",
      fileName: "example.db",
      options: [{ id: "people", label: "People" }],
      selectorLabel: "Choose table",
      selectorDataAttribute: "table",
      previousLabel: "Previous",
      nextLabel: "Next",
      queryFailedMessage: "Query failed",
      signal: new AbortController().signal,
      loadPage,
    });
    roots.push(view.root);

    view.root.querySelector<HTMLButtonElement>("[data-next]")!.click();
    await vi.waitFor(() => expect(view.root.querySelector("[role=alert]")?.textContent).toBe("Query failed"));
  });

  it("toggles SQL console, runs paginated read-only queries, surfaces errors, and resets to table view", async () => {
    const loadPage = vi.fn(async (optionId: string, pageIndex: number) =>
      page(`${optionId}-${pageIndex}`, pageIndex * 100, false)
    );
    const runQuery = vi.fn(async (sql: string, pageIndex: number) => {
      if (sql.includes("DELETE")) throw new Error("Only read-only SQL queries are permitted\nstack line");
      return page(`sql:${sql}:${pageIndex}`, pageIndex * 100, pageIndex === 0);
    });
    const view = await createPagedTableViewer({
      className: "example-viewer",
      fileName: "example.db",
      options: [{ id: "people", label: "People" }, { id: "orders", label: "Orders" }],
      selectorLabel: "Choose table",
      selectorDataAttribute: "table",
      previousLabel: "Previous",
      nextLabel: "Next",
      queryFailedMessage: "Query failed",
      signal: new AbortController().signal,
      loadPage,
      sqlConsole: {
        toggleLabel: "SQL",
        inputLabel: "SQL query",
        placeholder: "SELECT * FROM people",
        runLabel: "Run",
        resetLabel: "Table view",
        hintLabel: "Read-only",
        defaultQuery: (id) => `SELECT * FROM "${id}" LIMIT 100`,
        runQuery,
      },
    });
    document.body.append(view.root);
    roots.push(view.root);

    const toggle = view.root.querySelector<HTMLButtonElement>("[data-sql-toggle]")!;
    const panel = view.root.querySelector<HTMLElement>("[data-sql-panel]")!;
    const input = view.root.querySelector<HTMLTextAreaElement>("[data-sql-input]")!;
    const run = view.root.querySelector<HTMLButtonElement>("[data-sql-run]")!;
    const reset = view.root.querySelector<HTMLButtonElement>("[data-sql-reset]")!;
    const errorBox = view.root.querySelector<HTMLElement>("[data-sql-error]")!;

    expect(panel.hidden).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(reset.hidden).toBe(true);

    toggle.click();
    expect(panel.hidden).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(input.value).toBe('SELECT * FROM "people" LIMIT 100');

    // Run default query via button and paginate SQL result.
    run.click();
    await vi.waitFor(() => expect(view.root.textContent).toContain('sql:SELECT * FROM "people" LIMIT 100:0'));
    expect(reset.hidden).toBe(false);

    view.root.querySelector<HTMLButtonElement>("[data-next]")!.click();
    await vi.waitFor(() => expect(view.root.textContent).toContain('sql:SELECT * FROM "people" LIMIT 100:1'));
    expect(runQuery).toHaveBeenLastCalledWith('SELECT * FROM "people" LIMIT 100', 1);

    // Trigger error via Cmd+Enter; preserves previous table and shows concise first-line error.
    input.value = "DELETE FROM people";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true }));
    await vi.waitFor(() => expect(errorBox.hidden).toBe(false));
    expect(errorBox.textContent).toBe("Only read-only SQL queries are permitted");
    expect(view.root.textContent).toContain('sql:SELECT * FROM "people" LIMIT 100:1');

    // Reset back to table view.
    reset.click();
    await vi.waitFor(() => expect(view.root.textContent).toContain("people-0"));
    expect(reset.hidden).toBe(true);
    expect(errorBox.hidden).toBe(true);

    view.dispose();
  });
});

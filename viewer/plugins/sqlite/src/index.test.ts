import { afterEach, describe, expect, it, vi } from "vitest";
import { validateManifest } from "@anyfile/viewer-protocol";
import { createViewerTestContext, type ViewerTestContext } from "@anyfile/viewer-test";

import { sqliteViewer } from "./index";
import { sqliteManifest } from "./manifest";
import { createSQLiteSession, type SQLiteSession } from "./session";

vi.mock("./session", () => ({ createSQLiteSession: vi.fn() }));

const mockedCreateSession = vi.mocked(createSQLiteSession);
const contexts: ViewerTestContext[] = [];

afterEach(() => {
  for (const context of contexts.splice(0)) context.cleanup();
  vi.clearAllMocks();
});

describe("SQLite viewer", () => {
  it("publishes SQLite formats without DuckDB formats", () => {
    expect(() => validateManifest(sqliteManifest)).not.toThrow();
    expect(sqliteManifest.formats[0].extensions).toEqual([".sqlite", ".sqlite3", ".db"]);
  });

  it("renders tables, paginates, and disposes", async () => {
    const session: SQLiteSession = {
      tables: ["people"],
      query: vi.fn(async (_table, offset) => ({
        columns: [{ name: "name", type: "TEXT" }],
        rows: [[offset === 0 ? "Ada" : "Grace"]],
        hasMore: offset === 0,
      })),
      executeSql: vi.fn(async (_sql, offset) => ({
        columns: [{ name: "total" }],
        rows: [[offset === 0 ? "sql-row-0" : "sql-row-1"]],
        hasMore: offset === 0,
      })),
      dispose: vi.fn(async () => undefined),
    };
    mockedCreateSession.mockResolvedValue(session);
    const context = createViewerTestContext(new File(["sqlite"], "people.sqlite"));
    contexts.push(context);
    const reportPreview = vi.fn();
    const controller = await sqliteViewer.open({ ...context.context, reportPreview });

    expect(reportPreview).toHaveBeenCalledExactlyOnceWith({ outcome: "success", kind: "structure" });

    expect(context.container.textContent).toContain("Ada");
    context.container.querySelector<HTMLButtonElement>("[data-next]")!.click();
    await vi.waitFor(() => expect(context.container.textContent).toContain("Grace"));
    expect(session.query).toHaveBeenLastCalledWith("people", 100, 100);

    // Open SQL console, execute a custom read-only query, paginate, and return to table view.
    context.container.querySelector<HTMLButtonElement>("[data-sql-toggle]")!.click();
    const sqlInput = context.container.querySelector<HTMLTextAreaElement>("[data-sql-input]")!;
    expect(sqlInput.value).toBe('SELECT * FROM "people" LIMIT 100;');
    sqlInput.value = "SELECT COUNT(*) AS total FROM people";
    context.container.querySelector<HTMLButtonElement>("[data-sql-run]")!.click();
    await vi.waitFor(() => expect(context.container.querySelector("[data-viewport]")?.textContent).toContain("sql-row-0"));
    expect(session.executeSql).toHaveBeenLastCalledWith("SELECT COUNT(*) AS total FROM people", 0, 100);

    context.container.querySelector<HTMLButtonElement>("[data-next]")!.click();
    await vi.waitFor(() => expect(context.container.querySelector("[data-viewport]")?.textContent).toContain("sql-row-1"));
    expect(session.executeSql).toHaveBeenLastCalledWith("SELECT COUNT(*) AS total FROM people", 100, 100);

    context.container.querySelector<HTMLButtonElement>("[data-sql-reset]")!.click();
    await vi.waitFor(() => expect(context.container.textContent).toContain("Ada"));

    await controller.dispose();
    await controller.dispose();
    expect(session.dispose).toHaveBeenCalledOnce();
  });
});

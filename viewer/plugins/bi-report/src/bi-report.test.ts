import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertReadsWithin,
  createTrackedFile,
  createViewerTestContext,
  expectPreviewReported,
  truncated,
} from "@anyfile/viewer-test";

import { biReportViewer } from "./index";
import { probeBiReport } from "./probe";
import { MAX_BI_TWB_BYTES } from "./types";

function loadSampleBytes(name: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(readFileSync(resolve(process.cwd(), "examples", name)));
  return bytes.slice();
}

function loadSample(name: string): File {
  return new File([loadSampleBytes(name)], name);
}

describe("bi-report viewer", () => {
  it("probes valid .pbit, .pbix, .twb, and .twbx samples within bounded reads", async () => {
    for (const name of [
      "sales-template.pbit",
      "executive-report.pbix",
      "superstore-sample.twb",
      "regional-dashboard.twbx",
    ]) {
      const bytes = loadSampleBytes(name);
      const tracked = createTrackedFile(bytes, name);
      const level = await probeBiReport({
        file: tracked.file,
        signal: new AbortController().signal,
      });
      expect(level, name).toBe(3);
      assertReadsWithin(tracked.reads, [{ start: 0, end: 1024 * 1024 }]);
    }
  });

  it("rejects disguised, truncated, and unrelated files during probe", async () => {
    const signal = new AbortController().signal;
    expect(
      await probeBiReport({
        file: new File([new TextEncoder().encode("<html>not a workbook</html>")], "fake.twb"),
        signal,
      }),
    ).toBe(0);
    expect(
      await probeBiReport({
        file: new File([new TextEncoder().encode("not a zip")], "fake.pbix"),
        signal,
      }),
    ).toBe(0);
    expect(
      await probeBiReport({
        file: new File([new Uint8Array(truncated(loadSampleBytes("sales-template.pbit"), 12))], "short.pbit"),
        signal,
      }),
    ).toBe(0);
    expect(
      await probeBiReport({
        file: new File([new TextEncoder().encode("<workbook/>")], "notes.txt"),
        signal,
      }),
    ).toBe(0);
  });

  it("opens a Power BI .pbit template and supports tabs and calculation filtering", async () => {
    const test = createViewerTestContext(loadSample("sales-template.pbit"));
    const controller = await biReportViewer.open({ ...test.context, locale: "en" });
    try {
      expectPreviewReported(test, ["structure"]);
      expect(test.container.textContent).toContain("Power BI");
      expect(test.container.textContent).toContain("1.28");
      expect(test.container.textContent).toContain("RegionManager");

      const buttons = Array.from(test.container.querySelectorAll<HTMLButtonElement>("button.anyfile-inspector__tab"));
      const modelTab = buttons.find((b) => b.textContent?.includes("Data Model"));
      const calcTab = buttons.find((b) => b.textContent?.includes("Calculations"));
      const pagesTab = buttons.find((b) => b.textContent?.includes("Pages"));
      const pkgTab = buttons.find((b) => b.textContent?.includes("Package"));

      modelTab?.click();
      expect(test.container.textContent).toContain("Sales");
      expect(test.container.textContent).toContain("Calendar");
      expect(test.container.textContent).toContain("Sales.OrderDate");

      calcTab?.click();
      expect(test.container.textContent).toContain("Total Revenue");
      expect(test.container.textContent).toContain("SUM(Sales[Revenue])");
      expect(test.container.textContent).toContain("Sql.Database");

      const filterInput = test.container.querySelector<HTMLInputElement>("input[type='search']");
      expect(filterInput).not.toBeNull();
      filterInput!.value = "Profit Margin";
      filterInput!.dispatchEvent(new Event("input"));
      expect(test.container.textContent).toContain("Profit Margin");
      expect(test.container.textContent).not.toContain("Sql.Database");

      pagesTab?.click();
      expect(test.container.textContent).toContain("Executive Summary");
      expect(test.container.textContent).toContain("clusteredBarChart");
      expect(test.container.textContent).toContain("Detail Drillthrough");

      pkgTab?.click();
      expect(test.container.textContent).toContain("DataModelSchema");
      expect(test.container.textContent).toContain("Report/Layout");
    } finally {
      await controller.dispose();
      await controller.dispose();
      test.cleanup();
    }
    expect(test.container.childElementCount).toBe(0);
  });

  it("opens a Power BI .pbix report with binary DataModel notice and zh-CN copy", async () => {
    const test = createViewerTestContext(loadSample("executive-report.pbix"));
    const controller = await biReportViewer.open(test.context);
    try {
      expectPreviewReported(test, ["structure"]);
      expect(test.container.textContent).toContain("Power BI 报表");
      expect(test.container.textContent).toContain("VertiPaq");
      expect(test.container.textContent).toContain("SalesModel");
    } finally {
      await controller.dispose();
      test.cleanup();
    }
  });

  it("opens Tableau .twb and .twbx workbooks and renders data sources, formulas, and dashboards", async () => {
    for (const name of ["superstore-sample.twb", "regional-dashboard.twbx"]) {
      const test = createViewerTestContext(loadSample(name));
      const controller = await biReportViewer.open({ ...test.context, locale: "en" });
      try {
        expectPreviewReported(test, ["structure"]);
        expect(test.container.textContent).toContain("Tableau");
        expect(test.container.textContent).toContain("Superstore Sales");
        expect(test.container.textContent).toContain("bi-db.internal");

        const buttons = Array.from(test.container.querySelectorAll<HTMLButtonElement>("button.anyfile-inspector__tab"));
        buttons.find((b) => b.textContent?.includes("Calculations"))?.click();
        expect(test.container.textContent).toContain("Profit Ratio");
        expect(test.container.textContent).toContain("SUM([profit]) / SUM([sales])");
        expect(test.container.textContent).toContain("Target Margin");

        buttons.find((b) => b.textContent?.includes("Pages"))?.click();
        expect(test.container.textContent).toContain("Sales by Region");
        expect(test.container.textContent).toContain("Executive Overview");
      } finally {
        await controller.dispose();
        test.cleanup();
      }
    }
  });

  it("rejects invalid files, oversized .twb inputs, and respects abort lifecycle", async () => {
    const bad = createViewerTestContext(
      new File([new TextEncoder().encode("not a workbook")], "corrupt.twb"),
    );
    await expect(biReportViewer.open(bad.context)).rejects.toMatchObject({ code: "invalid-file" });
    expect(bad.container.childElementCount).toBe(0);
    bad.cleanup();

    const oversizedFile = new File(["<workbook/>"], "huge.twb");
    Object.defineProperty(oversizedFile, "size", { value: MAX_BI_TWB_BYTES + 1 });
    const huge = createViewerTestContext(oversizedFile);
    await expect(biReportViewer.open(huge.context)).rejects.toMatchObject({ code: "resource-limit" });
    huge.cleanup();

    const preAborted = createViewerTestContext(loadSample("superstore-sample.twb"));
    preAborted.abortController.abort();
    await expect(biReportViewer.open(preAborted.context)).rejects.toMatchObject({ name: "AbortError" });
    expect(preAborted.container.childElementCount).toBe(0);
    preAborted.cleanup();

    const active = createViewerTestContext(loadSample("superstore-sample.twb"));
    const controller = await biReportViewer.open(active.context);
    active.abortController.abort();
    expect(active.container.childElementCount).toBe(0);
    await controller.dispose();
    active.cleanup();
  });
});

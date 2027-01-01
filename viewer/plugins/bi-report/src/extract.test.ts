// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  HARD_READ_MAX_BYTES,
  type ExtractContext,
  type VendorAssets,
} from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";
import { MAX_BI_TWB_BYTES } from "./types";

const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function samplePath(name: string): string {
  return resolve(process.cwd(), "examples", name);
}

function contextFor(name: string): ExtractContext {
  const bytes = new Uint8Array(readFileSync(samplePath(name)));
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([bytes.slice()], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("bi-report ./extract", () => {
  it("passes extractor compliance across .pbit, .pbix, .twb, and .twbx samples", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "sales-template.pbit",
        filePath: samplePath("sales-template.pbit"),
        invalidBytes: new TextEncoder().encode("not a pbit"),
        filter: "Power BI",
        smallMaxBytes: 250,
      },
      {
        name: "sales-template.pbit",
        filePath: samplePath("sales-template.pbit"),
        targetId: "calculations",
        filter: "Revenue",
        smallMaxBytes: 220,
      },
      {
        name: "sales-template.pbit",
        filePath: samplePath("sales-template.pbit"),
        targetId: "table:1",
        filter: "OrderID",
        smallMaxBytes: 200,
      },
      {
        name: "executive-report.pbix",
        filePath: samplePath("executive-report.pbix"),
        invalidBytes: new TextEncoder().encode("not a pbix"),
        filter: "Executive",
        smallMaxBytes: 220,
      },
      {
        name: "superstore-sample.twb",
        filePath: samplePath("superstore-sample.twb"),
        invalidBytes: new TextEncoder().encode("<root/>"),
        filter: "Tableau",
        smallMaxBytes: 220,
      },
      {
        name: "regional-dashboard.twbx",
        filePath: samplePath("regional-dashboard.twbx"),
        targetId: "pages",
        filter: "Executive",
        smallMaxBytes: 220,
      },
    ]);
  });

  it("extracts Power BI .pbit data model, DAX measures, Power Query M, roles, and pages", async () => {
    const ctx = contextFor("sales-template.pbit");
    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata).toMatchObject({
      format: "pbit",
      platform: "Power BI",
      version: "1.28",
      tableCount: 2,
      relationshipCount: 1,
      pageCount: 2,
      visualCount: 3,
      roleCount: 1,
      hasBinaryDataModel: false,
    });
    expect(inspected.targets.map((t) => t.id)).toContain("calculations");
    expect(inspected.targets.map((t) => t.id)).toContain("roles");

    const calcs = await extractor.read(ctx, { target: "calculations", maxBytes: HARD_READ_MAX_BYTES });
    expect(calcs.content).toContain("Total Revenue");
    expect(calcs.content).toContain("SUM(Sales[Revenue])");
    expect(calcs.content).toContain("Profit Margin");
    expect(calcs.content).toContain("CALENDARAUTO()");
    expect(calcs.content).toContain("Sql.Database");

    const page1 = await extractor.read(ctx, { target: "page:1", maxBytes: HARD_READ_MAX_BYTES });
    expect(page1.content).toContain("Executive Summary");
    expect(page1.content).toContain("clusteredBarChart");
    expect(page1.content).toContain("Calendar.Year");

    const roles = await extractor.read(ctx, { target: "roles", maxBytes: HARD_READ_MAX_BYTES });
    expect(roles.content).toContain("RegionManager");
    expect(roles.content).toContain("USERPRINCIPALNAME()");
  });

  it("extracts Tableau .twb/.twbx data sources, custom SQL, formulas, parameters, and embedded entries", async () => {
    const twbCtx = contextFor("superstore-sample.twb");
    const inspected = await extractor.inspect(twbCtx);
    expect(inspected.metadata).toMatchObject({
      format: "twb",
      platform: "Tableau",
      version: "18.1",
      dataSourceCount: 1,
      pageCount: 3,
    });

    const ds = await extractor.read(twbCtx, { target: "datasources", maxBytes: HARD_READ_MAX_BYTES });
    expect(ds.content).toContain("Superstore Sales");
    expect(ds.content).toContain("bi-db.internal");
    expect(ds.content).toContain("SELECT region_id, target_revenue");

    const calcs = await extractor.read(twbCtx, { target: "calculations", maxBytes: HARD_READ_MAX_BYTES });
    expect(calcs.content).toContain("Profit Ratio");
    expect(calcs.content).toContain("SUM([profit]) / SUM([sales])");
    expect(calcs.content).toContain("Target Margin");

    const rels = await extractor.read(twbCtx, { target: "relationships", maxBytes: HARD_READ_MAX_BYTES });
    expect(rels.content).toContain("orders.region_id");
    expect(rels.content).toContain("regions.id");

    const twbxCtx = contextFor("regional-dashboard.twbx");
    const extracted = await extractor.openEntry!(twbxCtx, { entry: "Data/sales.csv", maxBytes: 1024 * 1024 });
    expect(extracted.name).toBe("Data/sales.csv");
    expect(new TextDecoder().decode(extracted.bytes)).toContain("1001,West,1250.50");
  });

  it("rejects unknown targets, missing/unsafe entries, and oversized inputs", async () => {
    const twbCtx = contextFor("superstore-sample.twb");
    await expect(
      extractor.read(twbCtx, { target: "table:99", maxBytes: HARD_READ_MAX_BYTES }),
    ).rejects.toMatchObject({ code: "target-not-found" });

    await expect(
      extractor.openEntry!(twbCtx, { entry: "Data/sales.csv", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "invalid-file" });

    const twbxCtx = contextFor("regional-dashboard.twbx");
    await expect(
      extractor.openEntry!(twbxCtx, { entry: "../secret.txt", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "invalid-file" });
    await expect(
      extractor.openEntry!(twbxCtx, { entry: "Data/missing.csv", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "target-not-found" });

    const hugeFile = new File(["<workbook/>"], "huge.twb");
    Object.defineProperty(hugeFile, "size", { value: MAX_BI_TWB_BYTES + 1 });
    await expect(
      extractor.inspect({
        source: createBufferBinarySource(new Uint8Array(0), "huge.twb"),
        file: hugeFile,
        vendor: NOOP_VENDOR,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: "resource-limit" });
  });
});

// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { AgentError, DEFAULT_READ_MAX_BYTES, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import { utils, write } from "xlsx";
import extractor from "./extract";

const EXAMPLES = resolve(import.meta.dirname, "../examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function createContext(filePath: string, name: string) {
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("excel ./extract compliance", () => {
  it("passes extractor compliance on demo.xlsx", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "demo.xlsx",
        filePath: resolve(EXAMPLES, "demo.xlsx"),
        invalidBytes: new TextEncoder().encode("not a zip workbook"),
        sampleQuery: 'SELECT "A", "B" FROM "Sheet2" WHERE "B" >= 2 ORDER BY "B"',
        writeQuery: 'DELETE FROM "Sheet2"',
        filter: "a",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("exposes sheets in targets and supports 1-based sheet:<n> indexing", async () => {
    const context = createContext(resolve(EXAMPLES, "demo.xlsx"), "demo.xlsx");
    const inspected = await extractor.inspect(context);
    expect(inspected.metadata.sheetCount).toBeGreaterThan(0);
    expect(inspected.targets.length).toBe(inspected.metadata.sheetCount);
    expect(inspected.targets[0].id).toMatch(/^sheet:/);

    const byIndex = await extractor.read(context, { target: "sheet:1", maxBytes: DEFAULT_READ_MAX_BYTES });
    const byId = await extractor.read(context, { target: inspected.targets[0].id, maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(byIndex.content).toBe(byId.content);
    expect(byIndex.contentType).toBe("markdown");
  });

  it("handles .xlsm with inflated dimension ref and empty styled cells without resource-limit", async () => {
    const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    const rns = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const sparseSheet =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="${ns}"><dimension ref="A1:XFD1048576"/><sheetData>` +
      `<row r="1"><c r="A1" t="inlineStr"><is><t>Key</t></is></c><c r="B1" t="inlineStr"><is><t>Val</t></is></c></row>` +
      `<row r="2"><c r="A2" t="inlineStr"><is><t>Alpha</t></is></c><c r="B2"><v>99</v></c></row>` +
      `<row r="90000"><c r="GZ90000" s="2"/></row>` +
      `</sheetData></worksheet>`;
    const bytes = zipSync({
      "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
      "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
      "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${ns}" xmlns:r="${rns}"><sheets><sheet name="Sparse" sheetId="1" r:id="rId1"/></sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
      "xl/worksheets/sheet1.xml": strToU8(sparseSheet),
    });
    const context = {
      source: createBufferBinarySource(bytes, "sparse.xlsm"),
      file: new File([bytes], "sparse.xlsm"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    const inspected = await extractor.inspect(context);
    expect(inspected.targets[0]?.size).toBe(2);
    const readResult = await extractor.read(context, { target: "sheet:1", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(readResult.content).toContain("Alpha");
    expect(readResult.content).toContain("99");
  });

  it("lists embedded media and objects as targets and reads them via openEntry", async () => {
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, utils.aoa_to_sheet([["Item", "Qty"], ["Pen", 2]]), "Data");
    const base = new Uint8Array(write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    const image = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const embedded = strToU8("PK\x03\x04-embedded-object");
    const bytes = zipSync({
      ...unzipSync(base),
      "xl/media/image1.png": image,
      "xl/embeddings/oleObject1.bin": embedded,
    });
    const context = {
      source: createBufferBinarySource(bytes, "embedded.xlsx"),
      file: new File([bytes], "embedded.xlsx"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    const inspected = await extractor.inspect(context);
    expect(inspected.metadata.embeddedFileCount).toBe(2);
    expect(inspected.targets.filter((target) => target.kind === "entry")).toEqual([
      { id: "entry:xl/media/image1.png", title: "xl/media/image1.png", kind: "entry", size: image.byteLength },
      {
        id: "entry:xl/embeddings/oleObject1.bin",
        title: "xl/embeddings/oleObject1.bin",
        kind: "entry",
        size: embedded.byteLength,
      },
    ]);

    const openedImage = await extractor.openEntry!(context, { entry: "entry:xl/media/image1.png", maxBytes: 1024 });
    expect(openedImage.name).toBe("image1.png");
    expect(Array.from(openedImage.bytes)).toEqual(Array.from(image));

    const byBarePath = await extractor.openEntry!(context, {
      entry: "xl/embeddings/oleObject1.bin",
      maxBytes: 1024,
    });
    expect(byBarePath.bytes.byteLength).toBe(embedded.byteLength);
    const byBasename = await extractor.openEntry!(context, { entry: "oleObject1.bin", maxBytes: 1024 });
    expect(byBasename.name).toBe("oleObject1.bin");

    await expect(
      extractor.openEntry!(context, { entry: "entry:xl/media/image1.png", maxBytes: 3 }),
    ).rejects.toMatchObject({ code: "resource-limit" });
    await expect(
      extractor.openEntry!(context, { entry: "entry:xl/media/missing.png", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "target-not-found" });
  });

  it("opens embedded entries beyond MAX_ENTRY_TARGETS and on extensionless ZIP workbooks", async () => {
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, utils.aoa_to_sheet([["K", "V"], ["A", 1]]), "Data");
    const base = new Uint8Array(write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    const extraEntries: Record<string, Uint8Array> = {};
    for (let i = 1; i <= 55; i += 1) {
      extraEntries[`xl/media/img-${String(i).padStart(2, "0")}.bin`] = strToU8(`payload-${i}`);
    }
    const bytes = zipSync({ ...unzipSync(base), ...extraEntries });

    // Extensionless filename routed by ZIP magic still exposes and reads embedded entries.
    const context = {
      source: createBufferBinarySource(bytes, "magic-routed-workbook"),
      file: new File([bytes], "magic-routed-workbook"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    const inspected = await extractor.inspect(context);
    expect(inspected.targetsTruncated).toBe(true);
    expect(inspected.targets.filter((target) => target.kind === "entry")).toHaveLength(50);

    const lateEntry = await extractor.openEntry!(context, {
      entry: "entry:xl/media/img-55.bin",
      maxBytes: 1024,
    });
    expect(lateEntry.name).toBe("img-55.bin");
    expect(new TextDecoder().decode(lateEntry.bytes)).toBe("payload-55");
  });

  it("supports read-only SQL filtering, column projection, aggregation, and UTF-8 on CSV and TSV", async () => {
    const csvText = [
      'id,name,region,amount,amount,""',
      '1,"Alice, A.",北京,120.5,10,x',
      "2,Bob,EU,89.25,20,y",
      "3,Carol,北京,250,30,z",
    ].join("\n");
    const csvBytes = new TextEncoder().encode(csvText);
    const csvCtx = {
      source: createBufferBinarySource(csvBytes, "sales.csv"),
      file: new File([csvBytes], "sales.csv"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };

    const inspected = await extractor.inspect(csvCtx);
    expect(inspected.metadata.sheets).toEqual([
      {
        name: "Sheet1",
        rows: 4,
        dataRows: 3,
        columnCount: 6,
        hasHeaderRow: true,
        columns: ["id", "name", "region", "amount", "amount_2", "F"],
      },
    ]);

    const projected = await extractor.query!(csvCtx, {
      sql: 'SELECT "name", "amount" FROM "Sheet1" WHERE "region" = \'北京\' AND "amount" > 100 ORDER BY "amount" DESC',
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(projected.content).toContain("| name | amount |");
    expect(projected.content).toContain("| Carol | 250 |");
    expect(projected.content).toContain("| Alice, A. | 120.5 |");
    expect(projected.content).not.toContain("Bob");

    const aggregated = await extractor.query!(csvCtx, {
      sql: 'SELECT "region", COUNT(*) AS cnt, SUM("amount") AS total FROM "Sheet1" GROUP BY "region" ORDER BY total DESC',
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(aggregated.content).toContain("| 北京 | 2 | 370.5 |");
    expect(aggregated.content).toContain("| EU | 1 | 89.25 |");

    const tsvBytes = new TextEncoder().encode("item\tqty\tprice\nWidget\t3\t12.5\nGadget\t1\t99\n");
    const tsvCtx = {
      source: createBufferBinarySource(tsvBytes, "orders.tsv"),
      file: new File([tsvBytes], "orders.tsv"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    const tsvResult = await extractor.query!(tsvCtx, {
      sql: 'SELECT "item", ("qty" * "price") AS line_total FROM "Sheet1" WHERE "qty" > 1',
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(tsvResult.content).toContain("| Widget | 37.5 |");
    expect(tsvResult.content).not.toContain("Gadget");
  });

  it("supports multi-sheet JOINs, target scoping, pagination, and read-only SQL guard on XLSX", async () => {
    const wb = utils.book_new();
    utils.book_append_sheet(
      wb,
      utils.aoa_to_sheet([
        ["Region", "Product", "Amount"],
        ["US", "Alpha", 100],
        ["EU", "Beta", 200],
        ["US", "Gamma", 300],
      ]),
      "Sales",
    );
    utils.book_append_sheet(
      wb,
      utils.aoa_to_sheet([
        ["Region", "Target"],
        ["US", 350],
        ["EU", 150],
      ]),
      "Targets",
    );
    const bytes = new Uint8Array(write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    const ctx = {
      source: createBufferBinarySource(bytes, "multi.xlsx"),
      file: new File([bytes], "multi.xlsx"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };

    const joined = await extractor.query!(ctx, {
      sql: 'SELECT s."Region", SUM(s."Amount") AS actual, t."Target" FROM "Sales" s JOIN "Targets" t ON s."Region" = t."Region" GROUP BY s."Region", t."Target" ORDER BY s."Region"',
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(joined.content).toContain("| EU | 200 | 150 |");
    expect(joined.content).toContain("| US | 400 | 350 |");

    // Target scoping loads only the selected worksheet.
    const scoped = await extractor.query!(ctx, {
      target: "sheet:Sales",
      sql: 'SELECT "Product" FROM "Sales" ORDER BY "Amount" DESC',
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(scoped.content).toContain("Gamma");
    await expect(
      extractor.query!(ctx, {
        target: "sheet:Sales",
        sql: 'SELECT * FROM "Targets"',
        maxBytes: DEFAULT_READ_MAX_BYTES,
      }),
    ).rejects.toMatchObject({ code: "invalid-argument" } satisfies Partial<AgentError>);

    // Unknown target fails with target-not-found.
    await expect(
      extractor.query!(ctx, {
        target: "sheet:Missing",
        sql: "SELECT 1",
        maxBytes: DEFAULT_READ_MAX_BYTES,
      }),
    ).rejects.toMatchObject({ code: "target-not-found" } satisfies Partial<AgentError>);

    // Cursor pagination walks all query rows without repeats.
    const page1 = await extractor.query!(ctx, {
      sql: 'SELECT "Product", "Amount" FROM "Sales" ORDER BY "Amount"',
      maxBytes: 75,
    });
    expect(page1.truncated).toBe(true);
    expect(page1.nextCursor).toBeDefined();
    const page2 = await extractor.query!(ctx, {
      sql: 'SELECT "Product", "Amount" FROM "Sales" ORDER BY "Amount"',
      cursor: page1.nextCursor,
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(page2.content).toContain("Gamma");

    // Write / multi-statement SQL is rejected.
    for (const blocked of ['DROP TABLE "Sales"', 'SELECT 1; DELETE FROM "Sales"', "PRAGMA user_version = 1"]) {
      await expect(
        extractor.query!(ctx, { sql: blocked, maxBytes: DEFAULT_READ_MAX_BYTES }),
      ).rejects.toMatchObject({ code: "unsupported-capability" } satisfies Partial<AgentError>);
    }
  });
});

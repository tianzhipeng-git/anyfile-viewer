// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { DEFAULT_READ_MAX_BYTES, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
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
});

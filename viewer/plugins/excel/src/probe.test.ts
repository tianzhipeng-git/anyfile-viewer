import { describe, expect, it } from "vitest";

import { excelManifest } from "./manifest";
import { probeExcelWorkbook } from "./probe";

const SPREADSHEET_ML_SAMPLE = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"></Workbook>`;

describe("excel viewer probe", () => {
  it.each(
    excelManifest.formats
      .flatMap((format) => [...format.extensions])
      .filter((extension) => extension !== ".xml"),
  )(
    "reports main-content support for %s, including uppercase names",
    async (extension) => {
      for (const name of [`sample${extension}`, `SAMPLE${extension.toUpperCase()}`]) {
        await expect(probeExcelWorkbook({
          file: new File([], name), signal: new AbortController().signal,
        })).resolves.toBe(3);
      }
    },
  );

  it("claims .xml only when bytes contain SpreadsheetML markers", async () => {
    for (const name of ["sheet.xml", "SHEET.XML"]) {
      await expect(probeExcelWorkbook({
        file: new File([SPREADSHEET_ML_SAMPLE], name), signal: new AbortController().signal,
      })).resolves.toBe(3);
    }
    await expect(probeExcelWorkbook({
      file: new File(["<invoice><id>42</id></invoice>"], "invoice.xml"), signal: new AbortController().signal,
    })).resolves.toBe(0);
    await expect(probeExcelWorkbook({
      file: new File([], "empty.xml"), signal: new AbortController().signal,
    })).resolves.toBe(0);
  });

  it("rejects an undeclared format", async () => {
    await expect(probeExcelWorkbook({
      file: new File([], "image.png"), signal: new AbortController().signal,
    })).resolves.toBe(0);
  });

  it("does not claim plain .txt files", async () => {
    await expect(probeExcelWorkbook({
      file: new File([], "notes.txt"), signal: new AbortController().signal,
    })).resolves.toBe(0);
  });

  it("propagates cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeExcelWorkbook({ file: new File([], "sample.csv"), signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});

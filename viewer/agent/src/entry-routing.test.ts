// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestZip } from "@anyfile/viewer-test";
import { AgentService } from "./agent-core";

const REPO_ROOT = resolve(__dirname, "../../..");
const MBOX_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/mbox/examples/mailbox.mbox");
const ISO_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/iso/examples/sample.iso");
const PDF_ATTACHMENT_SAMPLE = resolve(
  REPO_ROOT,
  "viewer/plugins/pdf/examples/form-annotations-attachments.pdf",
);
const SQLITE_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/sqlite/examples/sample.sqlite");
const SEVEN_ZIP_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/archive/examples/archive.7z");
const RAR_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/archive/examples/archive.rar");
const TAR_BZ2_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/archive/examples/archive.tar.bz2");
const TAR_XZ_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/archive/examples/archive.tar.xz");
const TAR_ZST_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/archive/examples/archive.tar.zst");
const PST_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/pst/examples/dist-list.pst");

describe("@anyfile/agent --entry routing and candidate fallback", { timeout: 60_000 }, () => {
  let tempDir = "";
  let service: AgentService;

  beforeAll(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "anyfile-entry-routing-"));
    service = new AgentService({ allowedRoots: [REPO_ROOT, tempDir], persistent: true });
  });

  afterAll(async () => {
    await service?.dispose();
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  });

  it("inspects and reads embedded attachments from mbox, iso, and pdf containers", async () => {
    // MBOX: checklist.txt attachment
    const mboxInspected = await service.inspectFile(MBOX_SAMPLE, { entries: ["attachment:2:0"] });
    expect(mboxInspected.pluginId).toBe("ace-code-text");
    expect(mboxInspected.capabilities).toContain("read");

    const mboxRead = await service.readFile(MBOX_SAMPLE, { entries: ["attachment:2:0"] });
    expect(mboxRead.pluginId).toBe("ace-code-text");
    expect(mboxRead.content).toContain("Checklist for the quarter:");
    expect(mboxRead.content).toContain("3. Ship release");

    // ISO: README.TXT and nested subdir/NOTES.TXT
    const isoInspected = await service.inspectFile(ISO_SAMPLE, { entries: ["entry:README.TXT"] });
    expect(isoInspected.pluginId).toBe("ace-code-text");
    expect(isoInspected.capabilities).toContain("read");

    const isoRead = await service.readFile(ISO_SAMPLE, { entries: ["entry:README.TXT"] });
    expect(isoRead.content).toContain("Hello from Anyfile ISO sample.");

    const isoNestedRead = await service.readFile(ISO_SAMPLE, { entries: ["subdir/NOTES.TXT"] });
    expect(isoNestedRead.content).toContain("Second file.");

    // PDF: invoice.xml attachment (must not fail on excel-workbook extension match)
    const pdfInspected = await service.inspectFile(PDF_ATTACHMENT_SAMPLE, {
      entries: ["attachment:invoice.xml"],
    });
    expect(pdfInspected.pluginId).toBe("ace-code-text");
    expect(pdfInspected.capabilities).toContain("read");
    expect(pdfInspected.metadata.language).toBe("xml");

    const pdfRead = await service.readFile(PDF_ATTACHMENT_SAMPLE, {
      entries: ["attachment:invoice.xml"],
    });
    expect(pdfRead.pluginId).toBe("ace-code-text");
    expect(pdfRead.content).toBe("<invoice><id>42</id></invoice>");
  });

  it("falls back to content-based magic routing when an embedded leaf has a misleading extension", async () => {
    const sqliteBytes = new Uint8Array(await readFile(SQLITE_SAMPLE));
    const zipBytes = createTestZip([
      { name: "disguised.xlsx", data: sqliteBytes },
    ]);
    const zipPath = join(tempDir, "misnamed-leaf.zip");
    await writeFile(zipPath, zipBytes);

    // excel-workbook claims .xlsx by extension and fails with invalid-file; Agent must re-route by magic bytes.
    const inspected = await service.inspectFile(zipPath, { entries: ["disguised.xlsx"] });
    expect(inspected.pluginId).toBe("sqlite-database");
    expect(inspected.matchedBy).toBe("magic");
    expect(inspected.capabilities).toContain("query");

    const queried = await service.queryFile(zipPath, {
      entries: ["disguised.xlsx"],
      sql: "SELECT name FROM users WHERE role = 'admin' ORDER BY id",
    });
    expect(queried.pluginId).toBe("sqlite-database");
    expect(queried.content).toContain("Alice");
  });

  it("re-probes intermediate containers by magic bytes when an extension-matched plugin cannot open entries", async () => {
    const pdfBytes = new Uint8Array(await readFile(PDF_ATTACHMENT_SAMPLE));
    const outerZip = createTestZip([
      // Disguised as .xlsx: excel-workbook matches by extension and rejects the non-ZIP bytes with invalid-file.
      { name: "bundles/report.xlsx", data: pdfBytes },
      // Extensionless container: magicFallback probes bytes directly and finds pdf-document.
      { name: "bundles/unnamed-container", data: pdfBytes },
    ]);
    const outerZipPath = join(tempDir, "misnamed-container.zip");
    await writeFile(outerZipPath, outerZip);

    const fromXlsx = await service.readFile(outerZipPath, {
      entries: ["bundles/report.xlsx", "attachment:invoice.xml"],
    });
    expect(fromXlsx.pluginId).toBe("ace-code-text");
    expect(fromXlsx.content).toBe("<invoice><id>42</id></invoice>");

    const fromUnnamed = await service.readFile(outerZipPath, {
      entries: ["bundles/unnamed-container", "attachment:invoice.xml"],
    });
    expect(fromUnnamed.pluginId).toBe("ace-code-text");
    expect(fromUnnamed.content).toBe("<invoice><id>42</id></invoice>");
  });

  it("falls back to content-based magic routing when the top-level file has a misleading extension", async () => {
    const sqliteBytes = new Uint8Array(await readFile(SQLITE_SAMPLE));
    const disguisedPath = join(tempDir, "disguised-top.xlsx");
    await writeFile(disguisedPath, sqliteBytes);

    // excel-workbook claims .xlsx by extension and fails with invalid-file; the worker re-routes by magic bytes.
    const inspected = await service.inspectFile(disguisedPath);
    expect(inspected.pluginId).toBe("sqlite-database");
    expect(inspected.matchedBy).toBe("magic");

    const read = await service.readFile(disguisedPath);
    expect(read.pluginId).toBe("sqlite-database");

    const queried = await service.queryFile(disguisedPath, {
      sql: "SELECT name FROM users WHERE role = 'admin' ORDER BY id",
    });
    expect(queried.pluginId).toBe("sqlite-database");
    expect(queried.content).toContain("Alice");
  });

  it("preserves the primary plugin's invalid-file error when no fallback candidate recognizes corrupt bytes", async () => {
    const corruptPath = join(tempDir, "corrupt.xlsx");
    await writeFile(corruptPath, new Uint8Array([0x00, 0x01, 0x02, 0x03, 0xff, 0xfe]));

    await expect(service.inspectFile(corruptPath)).rejects.toMatchObject({
      code: "invalid-file",
      pluginId: "excel-workbook",
    });
  });

  it("reads embedded DOCX parts and media via entry ids", async () => {
    const docxPath = join(tempDir, "with-embedding.docx");
    const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const REL = "http://schemas.openxmlformats.org/package/2006/relationships";
    await writeFile(
      docxPath,
      createTestZip([
        {
          name: "[Content_Types].xml",
          data: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`,
        },
        {
          name: "_rels/.rels",
          data: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${REL}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
        },
        {
          name: "word/document.xml",
          data: `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>Report with attachment</w:t></w:r></w:p></w:body></w:document>`,
        },
        { name: "word/embeddings/notes.txt", data: "Embedded notes body." },
      ]),
    );

    const inspected = await service.inspectFile(docxPath);
    expect(inspected.pluginId).toBe("word-document");
    expect(inspected.targets.map((target) => target.id)).toContain("entry:word/embeddings/notes.txt");

    const read = await service.readFile(docxPath, { entries: ["entry:word/embeddings/notes.txt"] });
    expect(read.pluginId).toBe("ace-code-text");
    expect(read.content).toContain("Embedded notes body.");
  });

  it("inspects and reads nested files inside a 7z archive via --entry", async () => {
    const inspected = await service.inspectFile(SEVEN_ZIP_SAMPLE);
    expect(inspected.pluginId).toBe("archive-metadata-viewer");
    expect(inspected.metadata.format).toBe("7z");
    expect(inspected.targets.map((target) => target.id)).toContain("entry:meta.json");

    const nested = await service.readFile(SEVEN_ZIP_SAMPLE, { entries: ["meta.json"] });
    expect(nested.pluginId).toBe("ace-code-text");
    expect(nested.content).toContain('"format":"7z"');
  });

  it("inspects and reads nested files inside a RAR archive and embedded PST messages via --entry", async () => {
    const rarInspected = await service.inspectFile(RAR_SAMPLE);
    expect(rarInspected.pluginId).toBe("archive-metadata-viewer");
    expect(rarInspected.targets.map((target) => target.id)).toContain("entry:资料/说明.txt");

    const rarRead = await service.readFile(RAR_SAMPLE, { entries: ["资料/说明.txt"] });
    expect(rarRead.pluginId).toBe("ace-code-text");
    expect(rarRead.content).toBe("unicode RAR payload\n");

    const pstListing = await service.readFile(PST_SAMPLE);
    const msgMatch = /\|\s*(message:[0-9a-f]+)\s*\|/i.exec(pstListing.content);
    expect(msgMatch).not.toBeNull();
    const pstMessage = await service.readFile(PST_SAMPLE, { target: msgMatch![1] });
    const embMatch = /`(attachment:[0-9a-f]+:[0-9a-f]+)`/i.exec(pstMessage.content);
    expect(embMatch).not.toBeNull();

    const embeddedRead = await service.readFile(PST_SAMPLE, { entries: [embMatch![1]] });
    expect(embeddedRead.pluginId).toBe("ace-code-text");
    expect(embeddedRead.content).toContain("This is the appointment at 9");
  });

  it("inspects and reads nested files inside .tar.bz2, .tar.xz, and .tar.zst via --entry", async () => {
    for (const [sample, format] of [
      [TAR_BZ2_SAMPLE, "bzip2 + TAR"],
      [TAR_XZ_SAMPLE, "XZ + TAR"],
      [TAR_ZST_SAMPLE, "Zstandard + TAR"],
    ] as const) {
      const inspected = await service.inspectFile(sample);
      expect(inspected.pluginId).toBe("archive-metadata-viewer");
      expect(inspected.metadata.format).toBe(format);
      expect(inspected.targets.map((target) => target.id)).toContain("entry:payload/README.txt");

      const nested = await service.readFile(sample, { entries: ["payload/README.txt"] });
      expect(nested.pluginId).toBe("ace-code-text");
      expect(nested.content).toContain("Anyfile archive metadata viewer example.");
    }
  });
});

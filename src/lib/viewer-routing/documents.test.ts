import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findViewerRegistrations, resolveViewerRegistrations } from "@anyfile/viewer-protocol";
import { viewerRegistrations } from "../viewer-registrations";

describe("document and office routing", () => {
  it("routes FreeMind ahead of text while retaining Objective-C++ support", async () => {
    const signal = new AbortController().signal;
    const mindMap = await resolveViewerRegistrations(new File(['<?xml version="1.0"?><map><node TEXT="Plan"/></map>'], "ideas.mm"), viewerRegistrations, { signal });
    expect(mindMap[0].registration.manifest.id).toBe("mind-map");
    const source = await resolveViewerRegistrations(new File(["#import <Foundation/Foundation.h>"], "source.mm"), viewerRegistrations, { signal });
    expect(source[0].registration.manifest.id).toBe("ace-code-text");
    expect(source.some(({ registration }) => registration.manifest.id === "mind-map")).toBe(false);
  });

  it("distinguishes PDF, PDF-compatible AI, and legacy PostScript artwork", async () => {
    const invalidPdf = await resolveViewerRegistrations(
      new File(["not a pdf"], "document.pdf"),
      viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(invalidPdf.map(({ registration }) => registration.manifest.id)).toEqual(["hex-viewer"]);

    const modernIllustrator = await resolveViewerRegistrations(
      new File(["%PDF-1.7\n% Illustrator data"], "artwork.ai"),
      viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(modernIllustrator.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["pdfjs-pdf", 4], ["hex-viewer", 1]]);

    const legacyIllustrator = await resolveViewerRegistrations(
      new File(["%!PS-Adobe-3.0 EPSF-3.0\n%%Creator: Adobe Illustrator\n"], "artwork.ai"),
      viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(legacyIllustrator.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["postscript-document", 3], ["hex-viewer", 1]]);

    const epsi = await resolveViewerRegistrations(
      new File(["%!PS-Adobe-3.0 EPSF-3.0\n"], "artwork.epsi"),
      viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(epsi.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["postscript-document", 3], ["hex-viewer", 1]]);
  });

  it("prefers Office viewers over archive inspection for ZIP-based documents", async () => {
    const officeBytes = readFileSync(join(process.cwd(), "viewer/plugins/archive/examples/archive.zip"));
    for (const [name, expected, level] of [
      ["document.docx", "word-document", 4],
      ["workbook.xlsx", "excel-workbook", 3],
      ["workbook.ods", "excel-workbook", 3],
      ["slides.pptx", "powerpoint-presentation", 4],
      ["show.ppsx", "powerpoint-presentation", 4],
    ] as const) {
      const resolved = await resolveViewerRegistrations(
        new File([officeBytes], name), viewerRegistrations,
        { signal: new AbortController().signal },
      );
      expect(resolved.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
        .toEqual([[expected, level], ["archive-metadata-viewer", 2], ["hex-viewer", 1]]);
    }
  });

  it("routes OpenDocument .odt and .odp packages ahead of archive inspection", async () => {
    const signal = new AbortController().signal;
    const odt = readFileSync(join(process.cwd(), "viewer/plugins/opendocument/examples/sample.odt"));
    const odp = readFileSync(join(process.cwd(), "viewer/plugins/opendocument/examples/sample.odp"));
    for (const [bytes, name] of [[odt, "brief.odt"], [odp, "deck.odp"]] as const) {
      const resolved = await resolveViewerRegistrations(new File([bytes], name), viewerRegistrations, { signal });
      expect(resolved.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
        .toEqual([["opendocument", 3], ["archive-metadata-viewer", 2], ["hex-viewer", 1]]);
    }
    const zipBytes = readFileSync(join(process.cwd(), "viewer/plugins/archive/examples/archive.zip"));
    const disguised = await resolveViewerRegistrations(new File([zipBytes], "disguised.odt"), viewerRegistrations, { signal });
    expect(disguised.some(({ registration }) => registration.manifest.id === "opendocument")).toBe(false);
  });

  it("routes iWork packages by content: IWA Pages/Keynote ahead of archive inspection, PEM keys away", async () => {
    const signal = new AbortController().signal;
    const pages = readFileSync(join(process.cwd(), "viewer/plugins/iwork/examples/testPages2013.pages"));
    const resolved = await resolveViewerRegistrations(new File([pages], "letter.pages"), viewerRegistrations, { signal });
    expect(resolved.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["iwork", 3], ["hex-viewer", 1]]);
    const pem = await resolveViewerRegistrations(new File(["-----BEGIN PRIVATE KEY-----\n"], "server.key"), viewerRegistrations, { signal });
    expect(pem.map(({ registration }) => registration.manifest.id)).toEqual(["hex-viewer"]);
  });

  it("routes XPS and OpenXPS packages by FixedPage content", async () => {
    const signal = new AbortController().signal;
    const xps = readFileSync(join(process.cwd(), "viewer/plugins/xps/examples/testPPT.xps"));
    for (const name of ["slides.xps", "slides.oxps"]) {
      const resolved = await resolveViewerRegistrations(new File([xps], name), viewerRegistrations, { signal });
      expect(resolved.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
        .toEqual([["xps-reader", 4], ["hex-viewer", 1]]);
    }
    const docx = await resolveViewerRegistrations(new File(["PK\u0003\u0004"], "disguised.xps"), viewerRegistrations, { signal });
    expect(docx.map(({ registration }) => registration.manifest.id)).toEqual(["hex-viewer"]);
  });

  it("routes OFD packages by their OFD.xml entry ahead of archive inspection", async () => {
    const signal = new AbortController().signal;
    const ofd = readFileSync(join(process.cwd(), "viewer/plugins/ofd/examples/invoice-sample.ofd"));
    const resolved = await resolveViewerRegistrations(new File([ofd], "invoice.ofd"), viewerRegistrations, { signal });
    expect(resolved.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["ofd-reader", 4], ["hex-viewer", 1]]);
    const zip = await resolveViewerRegistrations(new File(["PK\u0003\u0004"], "disguised.ofd"), viewerRegistrations, { signal });
    expect(zip.map(({ registration }) => registration.manifest.id)).toEqual(["hex-viewer"]);
  });

  it.each(["records.csv", "records.tsv"])("routes %s to main-content table viewers", async (name) => {
    const resolved = await resolveViewerRegistrations(
      new File(["name,value\nAlice,42\n"], name), viewerRegistrations,
      { signal: new AbortController().signal },
    );
    const tables = resolved.filter(({ registration }) =>
      ["excel-workbook", "duckdb-data"].includes(registration.manifest.id),
    );
    expect(tables.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["excel-workbook", 3], ["duckdb-data", 3]]);
    expect(resolved[0].registration.manifest.id).toBe("excel-workbook");
  });

  it("orders document, office and calendar candidates ahead of archive and hex fallbacks", () => {
    expect(findViewerRegistrations("report.docx", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["word-document", "archive-metadata-viewer", "hex-viewer"]);
    expect(findViewerRegistrations("legacy.doc", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["legacy-office", "hex-viewer"]);
    expect(findViewerRegistrations("notes.rtf", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["legacy-office", "hex-viewer"]);
    expect(findViewerRegistrations("slides.pptx", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["powerpoint-presentation", "archive-metadata-viewer", "hex-viewer"]);
    expect(findViewerRegistrations("slides.ppsx", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["powerpoint-presentation", "archive-metadata-viewer", "hex-viewer"]);
    expect(findViewerRegistrations("deck.ppt", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["legacy-office", "hex-viewer"]);
    expect(findViewerRegistrations("book.xlsx", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["excel-workbook", "archive-metadata-viewer", "hex-viewer"]);
    for (const extension of ["pst", "ost"]) {
      expect(findViewerRegistrations(`mailbox.${extension}`, viewerRegistrations).map(({ manifest }) => manifest.id))
        .toEqual(["outlook-pst", "hex-viewer"]);
    }
    for (const extension of ["ics", "vcf"]) {
      expect(findViewerRegistrations(`invite.${extension}`, viewerRegistrations).map(({ manifest }) => manifest.id))
        .toEqual(["calendar-contacts", "hex-viewer"]);
    }
    for (const extension of ["ofx", "qfx", "qbo"]) {
      expect(findViewerRegistrations(`statement.${extension}`, viewerRegistrations).map(({ manifest }) => manifest.id))
        .toEqual(["ofx-statement", "hex-viewer"]);
    }
    expect(findViewerRegistrations("archive.mbox", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["mbox-archive", "hex-viewer"]);
  });

  it("routes a real mbox archive to the mailbox viewer when probing bytes", async () => {
    const mboxBytes = readFileSync(join(process.cwd(), "viewer/plugins/mbox/examples/mailbox.mbox"));
    const resolved = await resolveViewerRegistrations(
      new File([new Uint8Array(mboxBytes)], "archive.mbox"), viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(resolved[0].registration.manifest.id).toBe("mbox-archive");
    expect(resolved[0].supportLevel).toBe(3);
  });

  it("routes a real OFX statement to the OFX viewer when probing bytes", async () => {
    const ofxBytes = readFileSync(join(process.cwd(), "viewer/plugins/ofx-statement/examples/checking.ofx"));
    const resolved = await resolveViewerRegistrations(
      new File([new Uint8Array(ofxBytes)], "statement.ofx"), viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(resolved[0].registration.manifest.id).toBe("ofx-statement");
    expect(resolved[0].supportLevel).toBe(3);
  });

  it("routes OLE2 .pub files to microsoft-publisher while leaving SSH .pub keys for text/hex", async () => {
    const signal = new AbortController().signal;
    const pubBytes = readFileSync(join(process.cwd(), "viewer/plugins/publisher/examples/fdo59355-1.pub"));
    const resolved = await resolveViewerRegistrations(
      new File([new Uint8Array(pubBytes)], "newsletter.pub"),
      viewerRegistrations,
      { signal },
    );
    expect(resolved[0].registration.manifest.id).toBe("microsoft-publisher");
    expect(resolved[0].supportLevel).toBe(3);

    const sshKey = await resolveViewerRegistrations(
      new File(["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockKey user@host\n"], "id_ed25519.pub"),
      viewerRegistrations,
      { signal },
    );
    expect(sshKey.some(({ registration }) => registration.manifest.id === "microsoft-publisher")).toBe(false);
  });

  it("routes Power BI and Tableau files to bi-report while rejecting disguised inputs", async () => {
    const signal = new AbortController().signal;
    for (const [sample, fileName] of [
      ["sales-template.pbit", "sales.pbit"],
      ["executive-report.pbix", "exec.pbix"],
      ["superstore-sample.twb", "superstore.twb"],
      ["regional-dashboard.twbx", "regional.twbx"],
    ] as const) {
      const bytes = readFileSync(join(process.cwd(), "viewer/plugins/bi-report/examples", sample));
      const resolved = await resolveViewerRegistrations(
        new File([new Uint8Array(bytes)], fileName),
        viewerRegistrations,
        { signal },
      );
      expect(resolved[0].registration.manifest.id, sample).toBe("bi-report");
      expect(resolved[0].supportLevel, sample).toBe(3);
    }

    const fakeTwb = await resolveViewerRegistrations(
      new File(["<html>not tableau</html>"], "fake.twb"),
      viewerRegistrations,
      { signal },
    );
    expect(fakeTwb.some(({ registration }) => registration.manifest.id === "bi-report")).toBe(false);
  });
});

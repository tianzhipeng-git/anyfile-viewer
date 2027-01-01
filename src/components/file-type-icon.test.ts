import { describe, expect, it } from "vitest";

import { viewerRegistrations } from "../lib/viewer-registrations";

import { getFileTypeKind } from "./file-type-icon";

describe("getFileTypeKind", () => {
  it.each([
    ["photo.HEIC", "image"],
    ["scan.DCM", "image"],
    ["scan.dicom", "image"],
    ["panorama.insp", "image"],
    ["panorama.360", "video"],
    ["panorama.osv", "video"],
    ["proxy.lrv", "video"],
    ["DJI_0001.LRF", "video"],
    ["clip.webm", "video"],
    ["movie.mkv", "video"],
    ["recording.flac", "audio"],
    ["report.docx", "document"],
    ["manual.chm", "document"],
    ["meeting.ics", "document"],
    ["contact.vcf", "document"],
    ["legacy.doc", "document"],
    ["notes.rtf", "document"],
    ["schedule.MPP", "document"],
    ["artwork.eps", "document"],
    ["artwork.epsi", "document"],
    ["print.ps", "document"],
    ["slides.pptx", "presentation"],
    ["deck.ppt", "presentation"],
    ["workbook.xlsx", "spreadsheet"],
    ["source.tsx", "code"],
    ["source.ts", "code"],
    ["capture.m2ts", "video"],
    ["records.parquet", "database"],
    ["scene.gltf", "model"],
    ["layout.fig", "design"],
    ["drawing.VSD", "design"],
    ["diagram.vsdx", "design"],
    ["ideas.XMIND", "design"],
    ["ideas.mmap", "design"],
    ["ideas.mm", "design"],
    ["artwork.ai", "design"],
    ["composition.psd", "design"],
    ["typeface.woff2", "font"],
    ["bundle.tar.gz", "archive"],
    ["module.wasm", "developer"],
    ["bundle.js.map", "developer"],
    ["matrix.npy", "developer"],
    ["server.pem", "developer"],
    ["root.der", "developer"],
    ["program.elf", "binary"],
    ["library.dll", "binary"],
    ["addon.node", "binary"],
    ["archive.a", "binary"],
    ["unknown.anyfile", "unknown"],
  ] as const)("classifies %s as %s", (fileName, expectedKind) => {
    expect(getFileTypeKind(fileName)).toBe(expectedKind);
  });

  it("keeps compressed structured data in its semantic category", () => {
    expect(getFileTypeKind("records.csv.gz")).toBe("spreadsheet");
    expect(getFileTypeKind("events.jsonl.zst")).toBe("code");
  });

  it("recognizes extensionless and dotfile names", () => {
    expect(getFileTypeKind("Dockerfile")).toBe("code");
    expect(getFileTypeKind(".env")).toBe("code");
  });

  it("covers every explicitly registered viewer format", () => {
    const missingExtensions = viewerRegistrations.flatMap(({ manifest }) =>
      manifest.formats.flatMap(({ extensions }) =>
        extensions
          .filter((extension) => extension !== "*")
          .filter((extension) => getFileTypeKind(`sample${extension}`) === "unknown")
      )
    );

    expect(missingExtensions).toEqual([]);
  });
});

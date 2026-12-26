import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findViewerRegistrations, resolveViewerRegistrations } from "@anyfile/viewer-protocol";
import { createTestZip } from "../../../viewer/testing/src/zip-fixture";
import { viewerRegistrations } from "../viewer-registrations";

describe("publication routing", () => {
  const singleFb2Zip = createTestZip([
    { name: "nested/book.fb2", data: readFileSync(join(process.cwd(), "viewer/plugins/fictionbook/examples/normal.fb2")) },
    { name: "readme.txt", data: "Original CC0 fixture" },
  ]);

  it.each([
    ["epub3.epub", "viewer/plugins/epub/examples/epub3.epub", "epub-reader"],
    ["little-square.cbz", "viewer/plugins/comic-book/examples/little-square.cbz", "comic-book-reader"],
    ["normal.fb2.zip", "viewer/plugins/fictionbook/examples/normal.fb2.zip", "fictionbook-reader"],
  ])("prefers the book reader while retaining archive inspection for %s", async (name, path, id) => {
    const file = new File([readFileSync(join(process.cwd(), path))], name);
    const result = await resolveViewerRegistrations(file, viewerRegistrations, { signal: new AbortController().signal });
    expect(result.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([[id, 4], ["archive-metadata-viewer", 2], ["hex-viewer", 1]]);
  });

  it("prefers fictionbook-reader for single-fb2.zip while retaining archive inspection", async () => {
    const file = new File([singleFb2Zip], "single-fb2.zip");
    const result = await resolveViewerRegistrations(file, viewerRegistrations, { signal: new AbortController().signal });
    expect(result.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["fictionbook-reader", 4], ["archive-metadata-viewer", 2], ["hex-viewer", 1]]);
  });

  it.each(["rar4.cbr", "rar5.cbr", "pages.cbt", "pages.cb7"])("keeps the archive alternative for %s", async (name) => {
    const file = new File([readFileSync(join(process.cwd(), "viewer/plugins/comic-book/examples", name))], name);
    const result = await resolveViewerRegistrations(file, viewerRegistrations, { signal: new AbortController().signal });
    expect(result.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["comic-book-reader", 4], ["archive-metadata-viewer", 2], ["hex-viewer", 1]]);
  });

  it("routes valid DjVu books and rejects invalid DjVu headers", async () => {
    const djvuBytes = readFileSync(join(process.cwd(), "viewer/plugins/djvu/examples/djvu3spec.djvu"));
    const djvu = await resolveViewerRegistrations(
      new File([djvuBytes], "spec.djvu"),
      viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(djvu.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["djvu-reader", 4], ["hex-viewer", 1]]);

    const invalidDjvu = await resolveViewerRegistrations(
      new File(["not a djvu"], "broken.djvu"),
      viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(invalidDjvu.map(({ registration }) => registration.manifest.id)).toEqual(["hex-viewer"]);
  });

  it("orders publication candidates ahead of hex fallback", () => {
    expect(findViewerRegistrations("manual.chm", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["chm-reader", "hex-viewer"]);
  });
});

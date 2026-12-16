// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { importRuntime } from "@anyfile/runtime-assets";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";
import { DEFAULT_READ_MAX_BYTES, type ExtractContext } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import { COMIC_ARCHIVE_RUNTIME, readCompressedArchive, type ArchiveModule } from "./compressed-archive";
import extractor from "./extract";

const EXAMPLE = resolve(process.cwd(), "examples/little-square.cbz");
const FIXTURES = resolve(process.cwd(), "examples");

function contextFor(path: string, name = path.split("/").pop()!): ExtractContext {
  const bytes = new Uint8Array(readFileSync(path));
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([bytes], name),
    vendor: createNodeVendorAssets(),
    signal: new AbortController().signal,
  };
}

describe("comic-book ./extract", () => {
  it("passes extractor compliance on the real CBZ example", async () => {
    await assertExtractorCompliance(extractor, [
      { name: "little-square.cbz", filePath: EXAMPLE, invalidBytes: new TextEncoder().encode("not a comic"), targetId: "page:1", filter: "Page", smallMaxBytes: 64 },
      { name: "little-square.cbz", filePath: EXAMPLE, targetId: "page:2", filter: "Image", smallMaxBytes: 90 },
    ]);
  }, 30_000);

  it("reports ComicInfo metadata and the page list", async () => {
    const context = contextFor(EXAMPLE);
    const { metadata, targets } = await extractor.inspect(context);
    expect(metadata).toMatchObject({
      format: "CBZ (ZIP)", pageCount: 4, imageTypes: { jpg: 2, png: 2 }, readingDirection: "left-to-right", hasComicInfo: true,
      comicInfo: { Title: "The Little Square", Series: "Anyfile Sample Comics", Number: "1", Writer: "anyfile-viewer contributors" },
    });
    expect((metadata.comicInfo as Record<string, string>).Summary).toMatch(/^A small orange square/);
    expect(targets.map((target) => target.id)).toEqual(["info", "pages", "page:1", "page:2", "page:3", "page:4"]);

    const pages = await extractor.read(context, { target: "pages", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(pages.content.split("\n").slice(2)).toEqual([
      "| 1 | pages/01.jpg | 6830 | FrontCover |  |",
      "| 2 | pages/02.png | 831 |  |  |",
      "| 3 | pages/03.jpg | 9039 |  | yes |",
      "| 4 | pages/10.png | 938 | BackCover |  |",
    ]);
    const all = await extractor.read(context, { maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(all.content).toMatch(/^# The Little Square\n/);
    expect(all.content).toContain("- **Writer**: anyfile-viewer contributors");
    expect(all.content).toContain("| 4 | pages/10.png | 938 | BackCover |  |");
  });

  it.each([
    ["pages.cbt", "CBT (TAR)"],
    ["pages.cb7", "CB7 (7z)"],
    ["rar4.cbr", "CBR (RAR 4)"],
    ["rar5.cbr", "CBR (RAR 5)"],
  ])("lists %s pages", async (name, format) => {
    const context = contextFor(resolve(FIXTURES, name));
    expect((await extractor.inspect(context)).metadata).toMatchObject({ format, pageCount: 5 });
    const { content } = await extractor.read(context, { target: "pages", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(content).toContain("| 5 | volume1/10.png | 217 |  |  |");
  }, 30_000);

  it("maps encrypted archives to encrypted-file", async () => {
    await expect(extractor.inspect(contextFor(resolve(FIXTURES, "encrypted.cbr")))).rejects.toMatchObject({ code: "encrypted-file" });
  });

  it("renders comic pages as RGBA in Node without a browser", async () => {
    const context = contextFor(EXAMPLE);
    const jpeg = await extractor.renderImage!(context, { target: "page:1", maxDimension: 64 });
    expect(jpeg.width).toBeLessThanOrEqual(64);
    expect(jpeg.height).toBeLessThanOrEqual(64);
    expect(jpeg.data.byteLength).toBe(jpeg.width * jpeg.height * 4);
    expect(jpeg.data.some((value, index) => index % 4 !== 3 && value > 0)).toBe(true);

    const png = await extractor.renderImage!(context, { maxDimension: 64 });
    expect(png.width).toBeGreaterThan(0);
    expect(png.data.byteLength).toBe(png.width * png.height * 4);

    await expect(extractor.renderImage!(context, { target: "page:9", maxDimension: 64 })).rejects.toMatchObject({ code: "target-not-found" });
    await expect(extractor.renderImage!(context, { target: "page:1", maxDimension: 0 })).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("reads one page image as an entry by path or page target", async () => {
    const context = contextFor(EXAMPLE);
    const byPath = await extractor.openEntry!(context, { entry: "pages/01.jpg", maxBytes: 1024 * 1024 });
    expect(byPath.name).toBe("01.jpg");
    expect(byPath.bytes.byteLength).toBe(6830);
    expect(Array.from(byPath.bytes.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);

    const byTarget = await extractor.openEntry!(context, { entry: "page:2", maxBytes: 1024 * 1024 });
    expect(byTarget.name).toBe("02.png");
    expect(byTarget.bytes.byteLength).toBe(831);

    await expect(extractor.openEntry!(context, { entry: "pages/missing.png", maxBytes: 1024 })).rejects.toMatchObject({ code: "target-not-found" });
    await expect(extractor.openEntry!(context, { entry: "pages/01.jpg", maxBytes: 100 })).rejects.toMatchObject({ code: "resource-limit" });
    await expect(extractor.openEntry!(context, { entry: " ", maxBytes: 1024 })).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("skips decompressing page images in metadataOnly mode for CBR/CB7", async () => {
    const vendor = createNodeVendorAssets();
    const { default: create } = await importRuntime<{ default(options: Record<string, unknown>): Promise<ArchiveModule> }>(
      await vendor.url(`${COMIC_ARCHIVE_RUNTIME}comic-archive.js`),
    );
    const mod = await create({ wasmBinary: await vendor.bytes(`${COMIC_ARCHIVE_RUNTIME}comic-archive.wasm`), print: () => {}, printErr: () => {} });
    const bytes = new Uint8Array(readFileSync(resolve(FIXTURES, "pages.cb7")));
    const result = readCompressedArchive(bytes, mod, { metadataOnly: true });
    expect(result.entries.filter((e) => !e.directory)).toHaveLength(5);
    expect(result.stored.size).toBe(0);
  }, 30_000);
});

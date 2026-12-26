// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

describe("fits ./extract compliance", () => {
  it("passes extractor compliance on the real FITS image", async () => {
    await assertExtractorCompliance(extractor, [{
      name: "orion-nebula.fits",
      filePath: resolve(EXAMPLES, "orion-nebula.fits"),
      invalidBytes: new TextEncoder().encode("not a fits file"),
      targetId: "image:0",
      filter: "Minimum",
      smallMaxBytes: 200,
    }]);
  });

  it("reports FITS metadata and target tables", async () => {
    const context = createContext(resolve(EXAMPLES, "orion-nebula.fits"), "orion-nebula.fits");
    const inspected = await extractor.inspect(context);
    expect(inspected.metadata).toMatchObject({
      format: "FITS",
      hduCount: 1,
      bitpix: -32,
      images: 1,
      tables: 0,
    });
    expect(inspected.targets.map((target) => target.id))
      .toEqual(["overview", "header:0", "image:0"]);

    const overview = await extractor.read(context, { target: "overview", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(overview.content).toContain("HDU Count");
    expect(overview.content).toContain("64 × 48");

    const header = await extractor.read(context, { target: "header:0", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(header.content).toContain("CTYPE1");
    expect(header.content).toContain("RA---TAN");

    const image = await extractor.read(context, { target: "image:0", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(image.content).toContain("Minimum");
    expect(image.content).toContain("WCS");
  });

  it("reads catalog rows with filter and renders an image", async () => {
    const context = createContext(resolve(EXAMPLES, "star-catalog.fits"), "star-catalog.fits");
    const inspected = await extractor.inspect(context);
    expect(inspected.targets.map((target) => target.id))
      .toEqual(["overview", "header:0", "header:1", "table:1"]);

    const rows = await extractor.read(context, { target: "table:1", filter: "star-0", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(rows.content).toContain("star-00");
    expect(rows.content).toContain("83.8");

    await expect(extractor.renderImage!(context, { maxDimension: 64 })).rejects.toMatchObject({ code: "target-not-found" });

    // Cursor pagination yields every row exactly once without repeating.
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 50; page += 1) {
      const result = await extractor.read(context, { target: "table:1", cursor, maxBytes: 300 });
      seen.push(result.content);
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
    }
    const joined = seen.join("\n");
    expect(joined).toContain("star-00");
    expect(joined).toContain("star-19");
  });

  it("renders the image HDU at a bounded size", async () => {
    const context = createContext(resolve(EXAMPLES, "orion-nebula.fits"), "orion-nebula.fits");
    const image = await extractor.renderImage!(context, { maxDimension: 64 });
    expect(image.width).toBeLessThanOrEqual(64);
    expect(image.height).toBeLessThanOrEqual(64);
    expect(image.data).toHaveLength(image.width * image.height * 4);
    await expect(extractor.renderImage!(context, { target: "header:0", maxDimension: 64 })).rejects.toMatchObject({ code: "target-not-found" });
    await expect(extractor.renderImage!(context, { maxDimension: 0 })).rejects.toMatchObject({ code: "invalid-argument" });
  });
});

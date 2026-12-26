// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import jpeg from "jpeg-js";
import { describe, expect, it } from "vitest";
import { HARD_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";
import { MAX_NOTEBOOK_BYTES } from "./parser";

const SAMPLE = resolve(process.cwd(), "examples/demo.ipynb");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };
const PNG_1X1_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==";

function context(bytes: Uint8Array = new Uint8Array(readFileSync(SAMPLE))): ExtractContext {
  return {
    source: createBufferBinarySource(bytes, "demo.ipynb"),
    file: new File([new Uint8Array(bytes)], "demo.ipynb"),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

function notebookBytes(cells: unknown[]): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells }));
}

function makeJpegBase64(width: number, height: number): string {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 220;
    data[i + 1] = 80;
    data[i + 2] = 40;
    data[i + 3] = 255;
  }
  const encoded = jpeg.encode({ width, height, data }, 90);
  return Buffer.from(encoded.data).toString("base64");
}

describe("jupyter notebook ./extract", () => {
  it("passes extractor compliance on the sample notebook", async () => {
    await assertExtractorCompliance(extractor, [
      { name: "demo.ipynb", filePath: SAMPLE, invalidBytes: new TextEncoder().encode("{\"nbformat\":4}"), filter: "code", smallMaxBytes: 300 },
      { name: "demo.ipynb", filePath: SAMPLE, targetId: "cell:3", filter: "plot_preview", smallMaxBytes: 120 },
      { name: "demo.ipynb", filePath: SAMPLE, targetId: "image:1", filter: "image/png", smallMaxBytes: 120 },
    ]);
  });

  it("summarizes notebook metadata and lists cells and embedded image entries", async () => {
    const inspected = await extractor.inspect(context());
    expect(inspected.metadata).toMatchObject({
      nbformat: 4,
      nbformatMinor: 5,
      kernel: "python3",
      language: "python",
      cellCount: 3,
      codeCellCount: 2,
      markdownCellCount: 1,
      imageCount: 1,
    });
    expect(inspected.targets.map(({ id }) => id)).toEqual(["cells", "cell:1", "cell:2", "cell:3", "image:1"]);
    expect(inspected.targets[4]).toMatchObject({
      id: "image:1",
      kind: "entry",
    });

    const table = await extractor.read(context(), { filter: "code", maxBytes: HARD_READ_MAX_BYTES });
    expect(table.content).toContain("| # | Type |");
    expect(table.content).toContain("print");
  });

  it("shows source and outputs of a cell with image target references instead of base64", async () => {
    const detail = await extractor.read(context(), { target: "cell:3", maxBytes: HARD_READ_MAX_BYTES });
    expect(detail.content).toContain("plot_preview()");
    expect(detail.content).toContain("PNG image");
    expect(detail.content).toContain("image:1");
    expect(detail.content).not.toContain("iVBORw0KGgo=");
    expect(detail.content).toContain("ZeroDivisionError: division by zero");

    const imageSummary = await extractor.read(context(), { target: "image:1", maxBytes: HARD_READ_MAX_BYTES });
    expect(imageSummary.content).toContain("cell-3-output-1.png");
    expect(imageSummary.content).toContain("image/png");
  });

  it("extracts PNG, JPEG, and sanitized SVG embedded images via openEntry", async () => {
    const jpegBase64 = makeJpegBase64(8, 6);
    const dirtySvg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10" onload="alert(1)"><script>x()</script><rect width="20" height="10"/></svg>';
    const bytes = notebookBytes([
      {
        cell_type: "code",
        execution_count: 1,
        metadata: {},
        source: "plots()",
        outputs: [
          { output_type: "display_data", metadata: {}, data: { "image/png": PNG_1X1_BASE64 } },
          { output_type: "display_data", metadata: {}, data: { "image/jpeg": jpegBase64 } },
          { output_type: "display_data", metadata: {}, data: { "image/svg+xml": dirtySvg } },
        ],
      },
    ]);

    const ctx = context(bytes);
    const pngEntry = await extractor.openEntry!(ctx, { entry: "image:1", maxBytes: 1024 * 1024 });
    expect(pngEntry.name).toBe("cell-1-output-1.png");
    expect(pngEntry.mimeType).toBe("image/png");
    expect(Array.from(pngEntry.bytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

    const jpegByName = await extractor.openEntry!(ctx, { entry: "cell-1-output-2.jpg", maxBytes: 1024 * 1024 });
    expect(jpegByName.name).toBe("cell-1-output-2.jpg");
    expect(jpegByName.mimeType).toBe("image/jpeg");
    expect(Array.from(jpegByName.bytes.subarray(0, 2))).toEqual([0xff, 0xd8]);

    const svgEntry = await extractor.openEntry!(ctx, { entry: "entry:image:3", maxBytes: 1024 * 1024 });
    expect(svgEntry.name).toBe("cell-1-output-3.svg");
    expect(svgEntry.mimeType).toBe("image/svg+xml");
    const svgText = new TextDecoder().decode(svgEntry.bytes);
    expect(svgText).toContain("<rect");
    expect(svgText).not.toMatch(/script|onload/i);

    await expect(extractor.openEntry!(ctx, { entry: "image:99", maxBytes: 1024 })).rejects.toMatchObject({
      code: "target-not-found",
    });
    await expect(extractor.openEntry!(ctx, { entry: "image:1", maxBytes: 8 })).rejects.toMatchObject({
      code: "resource-limit",
    });
  });

  it("renders embedded PNG and JPEG outputs via renderImage and rejects non-raster targets", async () => {
    const jpegBase64 = makeJpegBase64(16, 8);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>';
    const bytes = notebookBytes([
      {
        cell_type: "code",
        execution_count: 1,
        metadata: {},
        source: "render_test()",
        outputs: [
          { output_type: "display_data", metadata: {}, data: { "image/png": PNG_1X1_BASE64 } },
          { output_type: "display_data", metadata: {}, data: { "image/jpeg": jpegBase64 } },
          { output_type: "display_data", metadata: {}, data: { "image/svg+xml": svg } },
        ],
      },
    ]);

    const ctx = context(bytes);
    const pngImage = await extractor.renderImage!(ctx, { target: "image:1", maxDimension: 64 });
    expect(pngImage.width).toBe(1);
    expect(pngImage.height).toBe(1);
    expect(pngImage.data.byteLength).toBe(4);

    const jpegImage = await extractor.renderImage!(ctx, { target: "image:2", maxDimension: 8 });
    expect(jpegImage.width).toBe(8);
    expect(jpegImage.height).toBe(4);
    expect(jpegImage.data.byteLength).toBe(8 * 4 * 4);

    await expect(extractor.renderImage!(ctx, { target: "image:3", maxDimension: 64 })).rejects.toMatchObject({
      code: "unsupported-capability",
    });
    await expect(extractor.renderImage!(ctx, { target: "image:99", maxDimension: 64 })).rejects.toMatchObject({
      code: "target-not-found",
    });
    await expect(extractor.renderImage!(ctx, { target: "image:1", maxDimension: 0 })).rejects.toMatchObject({
      code: "invalid-argument",
    });

    const noImagesCtx = context(notebookBytes([{ cell_type: "markdown", metadata: {}, source: "text only" }]));
    await expect(extractor.renderImage!(noImagesCtx, { maxDimension: 64 })).rejects.toMatchObject({
      code: "unsupported-capability",
    });
  });

  it("bounds cell targets for large notebooks", async () => {
    const bytes = notebookBytes(Array.from({ length: 250 }, (_, index) => ({
      cell_type: "code", source: `x = ${index}`, metadata: {}, outputs: [],
    })));
    const inspected = await extractor.inspect(context(bytes));
    expect(inspected.targets).toHaveLength(201);
    expect(inspected.targetsTruncated).toBe(true);
  });

  it("rejects notebooks larger than 128 MiB before reading", async () => {
    const oversizedContext: ExtractContext = {
      source: {
        name: "huge.ipynb",
        size: MAX_NOTEBOOK_BYTES + 1,
        read: async () => { throw new Error("should not read"); },
        readSync: () => { throw new Error("should not read"); },
      },
      file: { name: "huge.ipynb", size: MAX_NOTEBOOK_BYTES + 1 } as File,
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    await expect(extractor.inspect(oversizedContext)).rejects.toMatchObject({ code: "resource-limit" });
    await expect(extractor.read(oversizedContext, { maxBytes: HARD_READ_MAX_BYTES })).rejects.toMatchObject({ code: "resource-limit" });
  });
});

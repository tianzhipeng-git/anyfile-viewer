// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  AgentError,
  DEFAULT_READ_MAX_BYTES,
  type ExtractContext,
  type RgbaImage,
  type VendorAssets,
} from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";

const EXAMPLES = resolve(__dirname, "../examples");
const SAMPLE_PXD = "sample.pxd";
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };
const SQLITE_HEADER = new TextEncoder().encode("SQLite format 3\0");

// Minimal 1x1 red RGBA PNG (valid IHDR + IDAT + IEND).
const RED_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54,
  0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0, 0x1f, 0x00, 0x05, 0x00, 0x01, 0xff,
  0x89, 0x99, 0x3d, 0x1d,
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

function makeContext(name: string, bytes: Uint8Array, filePath?: string): ExtractContext {
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([new Uint8Array(bytes)], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

function assertNonBlankRgba(image: RgbaImage): void {
  expect(image.data).toBeInstanceOf(Uint8ClampedArray);
  expect(image.data.byteLength).toBe(image.width * image.height * 4);
  let nonZero = 0;
  const firstR = image.data[0];
  const firstG = image.data[1];
  const firstB = image.data[2];
  let hasVariance = false;
  for (let i = 0; i < image.data.length; i += 4) {
    const r = image.data[i]!;
    const g = image.data[i + 1]!;
    const b = image.data[i + 2]!;
    if (r > 0 || g > 0 || b > 0) nonZero += 1;
    if (r !== firstR || g !== firstG || b !== firstB) hasVariance = true;
  }
  expect(nonZero).toBeGreaterThan(0);
  expect(hasVariance).toBe(true);
}

describe("pixelmator-pxd ./extract compliance & renderImage", () => {
  it("passes extractor compliance on the real PXD example fixture", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: SAMPLE_PXD,
        filePath: resolve(EXAMPLES, SAMPLE_PXD),
        invalidBytes: new TextEncoder().encode("not a pixelmator document"),
        filter: "icon_coin",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts canvas metadata, layer tree, and decodes WebP preview in Node", async () => {
    const pxdPath = resolve(EXAMPLES, SAMPLE_PXD);
    const ctx = makeContext(SAMPLE_PXD, new Uint8Array(readFileSync(pxdPath)), pxdPath);

    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata).toMatchObject({
      format: "pxd",
      width: 941,
      height: 1672,
      resolutionDpi: 72,
      appVersion: "Pixelmator Pro 3.5.6",
      previewFormat: "WEBP",
      previewEntry: "QuickLook/Thumbnail.webp",
      layerCount: 13,
      visibleLayerCount: 12,
    });
    expect(inspected.targets.map((t) => t.id)).toEqual(["summary", "layers", "composite"]);

    const layersRead = await extractor.read(ctx, { target: "layers", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(layersRead.content).toContain("divider");
    expect(layersRead.content).toContain("icon_coin");
    expect(layersRead.content).toContain("Image Layer (layer, hidden");

    const full = await extractor.renderImage!(ctx, { maxDimension: 2048 });
    expect(full.width).toBeGreaterThan(0);
    expect(full.height).toBeGreaterThan(0);
    assertNonBlankRgba(full);

    const scaled = await extractor.renderImage!(ctx, { target: "composite", maxDimension: 128 });
    expect(Math.max(scaled.width, scaled.height)).toBe(128);
    expect(scaled.width / scaled.height).toBeCloseTo(full.width / full.height, 1);
    assertNonBlankRgba(scaled);
  });

  it("supports PNG preview fallback and rejects invalid targets or maxDimension", async () => {
    const bytes = zipSync({ "metadata.info": SQLITE_HEADER, "QuickLook/Thumbnail.png": RED_PNG }, { level: 0 });
    const ctx = makeContext("minimal.pxd", bytes);

    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata).toMatchObject({
      format: "pxd",
      previewFormat: "PNG",
      layerCount: 0,
      visibleLayerCount: 0,
    });

    const rendered = await extractor.renderImage!(ctx, { maxDimension: 64 });
    expect(rendered.width).toBe(1);
    expect(rendered.height).toBe(1);
    expect(Array.from(rendered.data)).toEqual([255, 0, 0, 255]);

    await expect(
      extractor.renderImage!(ctx, { target: "missing", maxDimension: 64 }),
    ).rejects.toMatchObject({ code: "target-not-found" } satisfies Partial<AgentError>);

    await expect(
      extractor.renderImage!(ctx, { maxDimension: -4 }),
    ).rejects.toMatchObject({ code: "invalid-argument" } satisfies Partial<AgentError>);
  });
});

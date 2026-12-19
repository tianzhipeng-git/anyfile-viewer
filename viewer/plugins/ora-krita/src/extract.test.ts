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
const SAMPLE_ORA = "smallimage.ora";
const SAMPLE_KRA = "Comics-USTemplate.kra";
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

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
  for (let i = 0; i < image.data.length; i += 4) {
    if (image.data[i]! > 0 || image.data[i + 1]! > 0 || image.data[i + 2]! > 0) nonZero += 1;
  }
  expect(nonZero).toBeGreaterThan(0);
}

describe("ora-krita ./extract compliance & renderImage", () => {
  it("passes extractor compliance on real ORA and KRA example fixtures", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: SAMPLE_ORA,
        filePath: resolve(EXAMPLES, SAMPLE_ORA),
        invalidBytes: new TextEncoder().encode("not a layered document"),
        filter: "background",
        smallMaxBytes: 120,
      },
      {
        name: SAMPLE_KRA,
        filePath: resolve(EXAMPLES, SAMPLE_KRA),
        invalidBytes: new TextEncoder().encode("not a krita document"),
        filter: "Ink",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts metadata, nested layer tree, and renders bounded RGBA for KRA", async () => {
    const kraPath = resolve(EXAMPLES, SAMPLE_KRA);
    const ctx = makeContext(SAMPLE_KRA, new Uint8Array(readFileSync(kraPath)), kraPath);

    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata).toMatchObject({
      format: "kra",
      width: 2008,
      height: 3071,
      hasComposite: true,
      compositeEntry: "mergedimage.png",
    });
    expect(Number(inspected.metadata.layerCount)).toBeGreaterThan(3);
    expect(inspected.targets.map((t) => t.id)).toEqual(["summary", "layers", "composite"]);

    const layersRead = await extractor.read(ctx, { target: "layers", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(layersRead.content).toContain("Page0");
    expect(layersRead.content).toContain("Ink");

    const scaled = await extractor.renderImage!(ctx, { target: "composite", maxDimension: 160 });
    expect(scaled.height).toBe(160);
    expect(scaled.width).toBeLessThanOrEqual(160);
    expect(scaled.width / scaled.height).toBeCloseTo(2008 / 3071, 1);
    assertNonBlankRgba(scaled);
  });

  it("extracts metadata and renders fallback thumbnail for ORA without mergedimage.png", async () => {
    const oraPath = resolve(EXAMPLES, SAMPLE_ORA);
    const ctx = makeContext(SAMPLE_ORA, new Uint8Array(readFileSync(oraPath)), oraPath);

    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata).toMatchObject({
      format: "ora",
      width: 128,
      height: 128,
      layerCount: 3,
      visibleLayerCount: 3,
      hasComposite: true,
      compositeEntry: "Thumbnails/thumbnail.png",
    });

    const rendered = await extractor.renderImage!(ctx, { maxDimension: 64 });
    expect(rendered.width).toBe(64);
    expect(rendered.height).toBe(64);
    assertNonBlankRgba(rendered);
  });

  it("handles ORA without composite image and rejects invalid targets or maxDimension", async () => {
    const xml = new TextEncoder().encode(
      '<image w="32" h="16"><stack><layer name="Sketch" visibility="hidden" opacity="0.5" src="data/l0.png"/></stack></image>',
    );
    const bytes = zipSync({ "stack.xml": xml, "data/l0.png": new Uint8Array([1, 2, 3]) }, { level: 0 });
    const ctx = makeContext("no-preview.ora", bytes);

    const inspected = await extractor.inspect(ctx);
    expect(inspected.metadata).toMatchObject({
      format: "ora",
      width: 32,
      height: 16,
      layerCount: 1,
      visibleLayerCount: 0,
      hasComposite: false,
    });
    expect(inspected.targets.map((t) => t.id)).toEqual(["summary", "layers"]);

    await expect(
      extractor.renderImage!(ctx, { maxDimension: 64 }),
    ).rejects.toMatchObject({ code: "unsupported-capability" } satisfies Partial<AgentError>);

    await expect(
      extractor.renderImage!(ctx, { target: "unknown", maxDimension: 64 }),
    ).rejects.toMatchObject({ code: "target-not-found" } satisfies Partial<AgentError>);

    await expect(
      extractor.renderImage!(ctx, { maxDimension: 0 }),
    ).rejects.toMatchObject({ code: "invalid-argument" } satisfies Partial<AgentError>);
  });
});

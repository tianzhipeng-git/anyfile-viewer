// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExtractContext, VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import scene3dExtractor from "./extract";

const EXAMPLES = resolve(__dirname, "../examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function makeContext(name: string): ExtractContext {
  const filePath = resolve(EXAMPLES, name);
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes.slice()], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("scene-3d Agent extractor", () => {
  it("passes extractor compliance on USDA, USDZ, SPLAT, and SPZ real examples", async () => {
    await assertExtractorCompliance(scene3dExtractor, [
      {
        name: "cube-scene.usda",
        filePath: resolve(EXAMPLES, "cube-scene.usda"),
        invalidBytes: new TextEncoder().encode("not a usda file"),
        filter: "UnitCube",
        smallMaxBytes: 180,
      },
      {
        name: "prism-scene.usdz",
        filePath: resolve(EXAMPLES, "prism-scene.usdz"),
        invalidBytes: new TextEncoder().encode("not a usdz archive"),
        filter: "checker",
        smallMaxBytes: 180,
      },
      {
        name: "color-cloud.splat",
        filePath: resolve(EXAMPLES, "color-cloud.splat"),
        invalidBytes: new TextEncoder().encode("bad splat"),
        filter: "Gaussian",
        smallMaxBytes: 180,
      },
      {
        name: "color-cloud.spz",
        filePath: resolve(EXAMPLES, "color-cloud.spz"),
        invalidBytes: new TextEncoder().encode("not a spz file"),
        filter: "SPZ",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts concrete USD hierarchy, material, and texture metadata", async () => {
    const ctx = makeContext("prism-scene.usdz");
    const inspected = await scene3dExtractor.inspect(ctx);
    expect(inspected.metadata.format).toBe("usdz");
    expect(inspected.metadata.meshes).toBe(1);
    expect(inspected.metadata.textures).toBe(1);

    const summary = await scene3dExtractor.read(ctx, { target: "summary", maxBytes: 8192 });
    expect(summary.content).toContain("textures/checker.png");
    expect(summary.content).toContain("16 × 16");

    const hierarchy = await scene3dExtractor.read(ctx, { target: "hierarchy", maxBytes: 8192 });
    expect(hierarchy.content).toContain("TexturedPrism");
  });

  it("extracts concrete Gaussian splat statistics and samples", async () => {
    const ctx = makeContext("color-cloud.spz");
    const inspected = await scene3dExtractor.inspect(ctx);
    expect(inspected.metadata.format).toBe("spz");
    expect(inspected.metadata.totalSplats).toBe(128);
    expect(inspected.metadata.version).toBe(2);

    const samples = await scene3dExtractor.read(ctx, { target: "samples", maxBytes: 4096 });
    expect(samples.content).toContain("Sample Gaussian Splats");
  });
});

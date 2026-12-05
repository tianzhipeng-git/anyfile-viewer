// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExtractContext, VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import gpuTextureExtractor from "./extract";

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

describe("gpu-texture ./extract compliance & renderImage", () => {
  it("passes Agent extractor compliance on real DDS, KTX, and KTX2 fixtures", async () => {
    await assertExtractorCompliance(gpuTextureExtractor, [
      {
        name: "checker-bc1-mipmaps.dds",
        filePath: resolve(EXAMPLES, "checker-bc1-mipmaps.dds"),
        invalidBytes: new TextEncoder().encode("not a dds file"),
        filter: "Mipmap",
        smallMaxBytes: 180,
      },
      {
        name: "skybox-cubemap-rgba8.dds",
        filePath: resolve(EXAMPLES, "skybox-cubemap-rgba8.dds"),
        invalidBytes: new TextEncoder().encode("not a dds cubemap"),
        filter: "Cubemap",
        smallMaxBytes: 180,
      },
      {
        name: "gradient-bc7.ktx2",
        filePath: resolve(EXAMPLES, "gradient-bc7.ktx2"),
        invalidBytes: new TextEncoder().encode("not a ktx2 file"),
        filter: "KTXwriter",
        smallMaxBytes: 180,
      },
      {
        name: "pattern-rgba8.ktx",
        filePath: resolve(EXAMPLES, "pattern-rgba8.ktx"),
        invalidBytes: new TextEncoder().encode("not a ktx1 file"),
        filter: "KTXorientation",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("renders non-blank mip levels, cubemap cross, and channel inspection images", async () => {
    const ddsCtx = makeContext("checker-bc1-mipmaps.dds");
    const mip0 = await gpuTextureExtractor.renderImage!(ddsCtx, { target: "mip:0", maxDimension: 256 });
    expect(mip0.width).toBe(64);
    expect(mip0.height).toBe(64);
    expect(mip0.data.some((v, i) => i % 4 !== 3 && v > 100)).toBe(true);

    const cubeCtx = makeContext("skybox-cubemap-rgba8.dds");
    const cross = await gpuTextureExtractor.renderImage!(cubeCtx, { target: "cubemap-cross", maxDimension: 256 });
    expect(cross.width).toBe(128);
    expect(cross.height).toBe(96);

    const ktx2Ctx = makeContext("gradient-bc7.ktx2");
    const chR = await gpuTextureExtractor.renderImage!(ktx2Ctx, { target: "mip:0:channel:r", maxDimension: 128 });
    expect(chR.width).toBe(32);
    expect(chR.data[0]).toBe(chR.data[1]);
    expect(chR.data[1]).toBe(chR.data[2]);
  });
});

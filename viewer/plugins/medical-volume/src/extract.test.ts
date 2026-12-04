// @vitest-environment node
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import { readFileSync } from "node:fs";
import type { ExtractContext, VendorAssets } from "@anyfile/viewer-protocol";
import medicalVolumeExtractor from "./extract";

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

describe("medical-volume ./extract compliance & renderImage", () => {
  it("passes Agent extractor compliance on real NIfTI-1, NIfTI-1 gzip, and NRRD fixtures", async () => {
    await assertExtractorCompliance(medicalVolumeExtractor, [
      {
        name: "brain-phantom.nii",
        filePath: resolve(EXAMPLES, "brain-phantom.nii"),
        invalidBytes: new TextEncoder().encode("not a nifti file"),
        filter: "Dimensions",
        smallMaxBytes: 180,
      },
      {
        name: "brain-phantom.nii.gz",
        filePath: resolve(EXAMPLES, "brain-phantom.nii.gz"),
        invalidBytes: new TextEncoder().encode("not a gzipped nifti"),
        filter: "NIfTI",
        smallMaxBytes: 180,
      },
      {
        name: "phantom-3d.nrrd",
        filePath: resolve(EXAMPLES, "phantom-3d.nrrd"),
        invalidBytes: new TextEncoder().encode("NRRD0004\ntype: uint8\n"),
        filter: "modality",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("renders non-blank tri-planar composite and individual orthogonal slices", async () => {
    const ctx = makeContext("brain-phantom.nii.gz");
    const mpr = await medicalVolumeExtractor.renderImage!(ctx, { target: "mpr", maxDimension: 480 });
    expect(mpr.width).toBeGreaterThan(100);
    expect(mpr.width).toBeLessThanOrEqual(480);
    expect(mpr.data.byteLength).toBe(mpr.width * mpr.height * 4);

    const axial = await medicalVolumeExtractor.renderImage!(ctx, { target: "axial:12", maxDimension: 256 });
    expect(axial.width).toBe(32);
    expect(axial.height).toBe(32);
    expect(axial.data.some((v, idx) => idx % 4 !== 3 && v > 0)).toBe(true);
  });
});

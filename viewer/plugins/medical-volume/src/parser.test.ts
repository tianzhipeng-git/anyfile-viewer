// @vitest-environment node
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ViewerError } from "@anyfile/viewer-protocol";
import { assertProbeBoundedReads } from "@anyfile/viewer-test";
import { getVoxelValue, parseVolumeBytes, voxelToPhysical } from "./parser";
import { probeMedicalVolume } from "./probe";
import { renderSliceRgba, renderTriPlanarCompositeRgba } from "./slice-renderer";
import { MAX_VOLUME_INPUT_BYTES } from "./types";

function loadFixture(name: string): Uint8Array<ArrayBuffer> {
  const buf = readFileSync(`examples/${name}`);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
}

function makeNifti2Fixture(): Uint8Array<ArrayBuffer> {
  const nx = 4, ny = 4, nz = 3;
  const buf = new ArrayBuffer(544 + nx * ny * nz * 4);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  view.setInt32(0, 540, true); // sizeof_hdr = 540
  bytes.set([0x6e, 0x2b, 0x32, 0x00, 0x0d, 0x0a, 0x1a, 0x0a], 4); // n+2\0\r\n\x1a\n
  view.setInt16(12, 16, true); // FLOAT32
  view.setBigInt64(16, 3n, true); // ndim
  view.setBigInt64(24, BigInt(nx), true);
  view.setBigInt64(32, BigInt(ny), true);
  view.setBigInt64(40, BigInt(nz), true);
  view.setFloat64(112, 2.0, true);
  view.setFloat64(120, 2.0, true);
  view.setFloat64(128, 3.0, true);
  view.setBigInt64(168, 544n, true); // vox_offset
  view.setFloat64(176, 2.0, true); // scl_slope
  view.setFloat64(184, 10.0, true); // scl_inter
  view.setInt32(500, 2, true); // mm
  for (let i = 0; i < nx * ny * nz; i += 1) {
    view.setFloat32(544 + i * 4, i, true);
  }
  return bytes;
}

describe("medical-volume probe & parser", () => {
  it("probes real NIfTI-1, NIfTI-1 gzip, and NRRD fixtures with bounded reads", async () => {
    const nii = loadFixture("brain-phantom.nii");
    const niiGz = loadFixture("brain-phantom.nii.gz");
    const nrrd = loadFixture("phantom-3d.nrrd");

    const niiRes = await assertProbeBoundedReads(probeMedicalVolume, "brain-phantom.nii", { seedBytes: nii });
    const gzRes = await assertProbeBoundedReads(probeMedicalVolume, "brain-phantom.nii.gz", { seedBytes: niiGz });
    const nrrdRes = await assertProbeBoundedReads(probeMedicalVolume, "phantom-3d.nrrd", { seedBytes: nrrd });

    expect(niiRes.supportLevel).toBe(4);
    expect(gzRes.supportLevel).toBe(4);
    expect(nrrdRes.supportLevel).toBe(4);
  });

  it("rejects disguised, truncated, and non-volume inputs in probe and parser", async () => {
    const signal = new AbortController().signal;
    const fakeText = new TextEncoder().encode("not a nifti or nrrd file at all").slice();
    expect(await probeMedicalVolume({ file: new File([fakeText], "fake.nii"), signal })).toBe(0);
    expect(await probeMedicalVolume({ file: new File([gzipSync(fakeText).slice()], "fake.nii.gz"), signal })).toBe(0);
    expect(await probeMedicalVolume({ file: new File([fakeText], "fake.nrrd"), signal })).toBe(0);

    await expect(parseVolumeBytes(fakeText, signal)).rejects.toMatchObject({ code: "invalid-file" });

    // Truncated NIfTI-1 (valid header, missing voxel payload)
    const nii = loadFixture("brain-phantom.nii");
    await expect(parseVolumeBytes(nii.slice(0, 400), signal)).rejects.toMatchObject({ code: "invalid-file" });
  });

  it("parses real NIfTI-1 and NIfTI-1 gzip fixtures with exact geometry and intensities", async () => {
    const signal = new AbortController().signal;
    const vol = await parseVolumeBytes(loadFixture("brain-phantom.nii"), signal);
    expect(vol.format).toBe("nifti-1");
    expect(vol.compressed).toBe(false);
    expect(vol.dims).toEqual([32, 32, 24]);
    expect(vol.dimT).toBe(1);
    expect(vol.spacing).toEqual([1.5, 1.5, 2.0]);
    expect(vol.dataType).toBe("int16");
    expect(vol.description).toContain("brain phantom");
    expect(vol.stats.min).toBe(0);
    expect(vol.stats.max).toBe(1200);
    expect(voxelToPhysical(vol, 0, 0, 0)).toEqual([-24, -24, -24]);
    expect(getVoxelValue(vol, 0, 0, 0)).toBe(0);

    const gzVol = await parseVolumeBytes(loadFixture("brain-phantom.nii.gz"), signal);
    expect(gzVol.format).toBe("nifti-1");
    expect(gzVol.compressed).toBe(true);
    expect(gzVol.dims).toEqual([32, 32, 24]);
    expect(gzVol.stats.max).toBe(1200);
  });

  it("parses NIfTI-2 headers with slope/intercept rescaling", async () => {
    const signal = new AbortController().signal;
    const bytes = makeNifti2Fixture();
    expect(await probeMedicalVolume({ file: new File([bytes], "test.nii"), signal })).toBe(4);
    const vol = await parseVolumeBytes(bytes, signal);
    expect(vol.format).toBe("nifti-2");
    expect(vol.dims).toEqual([4, 4, 3]);
    expect(vol.spacing).toEqual([2, 2, 3]);
    // voxel 0 = 0*2 + 10 = 10, voxel 1 = 1*2 + 10 = 12
    expect(getVoxelValue(vol, 0, 0, 0)).toBe(10);
    expect(getVoxelValue(vol, 1, 0, 0)).toBe(12);
  });

  it("parses real gzip NRRD fixture and ASCII NRRD with space directions", async () => {
    const signal = new AbortController().signal;
    const vol = await parseVolumeBytes(loadFixture("phantom-3d.nrrd"), signal);
    expect(vol.format).toBe("nrrd");
    expect(vol.compressed).toBe(true);
    expect(vol.dims).toEqual([32, 32, 24]);
    expect(vol.spacing).toEqual([1.5, 1.5, 2.0]);
    expect(vol.coordinateSpace).toBe("left-posterior-superior");
    expect(vol.metadata.some((m) => m.key === "modality" && m.value === "MRI")).toBe(true);
    expect(vol.stats.max).toBeCloseTo(1.2, 3);

    // ASCII NRRD
    const asciiText = [
      "NRRD0004",
      "type: uint8",
      "dimension: 3",
      "sizes: 2 2 2",
      "encoding: ascii",
      "",
      "10 20 30 40 50 60 70 80",
    ].join("\n");
    const asciiVol = await parseVolumeBytes(new TextEncoder().encode(asciiText).slice(), signal);
    expect(asciiVol.dims).toEqual([2, 2, 2]);
    expect(getVoxelValue(asciiVol, 1, 1, 1)).toBe(80);

    // ASCII NRRD int32 & uint32 preserve full 32-bit integer precision (> 2^24)
    const int32Text = [
      "NRRD0004",
      "type: int32",
      "dimension: 2",
      "sizes: 2 1",
      "encoding: ascii",
      "",
      "16777217 -16777217",
    ].join("\n");
    const int32Vol = await parseVolumeBytes(new TextEncoder().encode(int32Text).slice(), signal);
    expect(int32Vol.voxels).toBeInstanceOf(Int32Array);
    expect(getVoxelValue(int32Vol, 0, 0, 0)).toBe(16777217);
    expect(getVoxelValue(int32Vol, 1, 0, 0)).toBe(-16777217);

    const uint32Text = [
      "NRRD0004",
      "type: uint32",
      "dimension: 2",
      "sizes: 2 1",
      "encoding: ascii",
      "",
      "16777217 4000000001",
    ].join("\n");
    const uint32Vol = await parseVolumeBytes(new TextEncoder().encode(uint32Text).slice(), signal);
    expect(uint32Vol.voxels).toBeInstanceOf(Uint32Array);
    expect(getVoxelValue(uint32Vol, 0, 0, 0)).toBe(16777217);
    expect(getVoxelValue(uint32Vol, 1, 0, 0)).toBe(4000000001);
  });

  it("rejects NIfTI volumes with ndim > 4 instead of silently truncating higher axes", async () => {
    const signal = new AbortController().signal;
    const nii5d = loadFixture("brain-phantom.nii").slice();
    const view = new DataView(nii5d.buffer, nii5d.byteOffset, nii5d.byteLength);
    view.setInt16(40, 5, true); // ndim = 5
    await expect(parseVolumeBytes(nii5d, signal)).rejects.toMatchObject({ code: "invalid-file" });
  });

  it("reports missing-related-file for detached .nhdr without workspace", async () => {
    const signal = new AbortController().signal;
    const nhdr = new TextEncoder().encode(
      "NRRD0004\ntype: uint8\ndimension: 3\nsizes: 2 2 2\nencoding: raw\ndata file: external.raw\n",
    ).slice();
    expect(await probeMedicalVolume({ file: new File([nhdr], "test.nhdr"), signal })).toBe(3);
    await expect(parseVolumeBytes(nhdr, signal)).rejects.toMatchObject({ code: "missing-related-file" });
  });

  it("enforces resource-limit on oversized input", async () => {
    const oversized = {
      size: MAX_VOLUME_INPUT_BYTES + 1,
      name: "huge.nii",
      slice: () => new Blob([]),
      stream: () => new ReadableStream(),
    } as unknown as File;
    const { parseVolumeFile } = await import("./parser");
    await expect(parseVolumeFile(oversized, new AbortController().signal)).rejects.toSatisfy(
      (err: unknown) => err instanceof ViewerError && err.code === "resource-limit",
    );
  });

  it("renders orthogonal slices and tri-planar composite RGBA buffers", async () => {
    const signal = new AbortController().signal;
    const vol = await parseVolumeBytes(loadFixture("brain-phantom.nii"), signal);

    const axial = renderSliceRgba(vol, "axial", 12, vol.stats.defaultWindow, "viridis");
    expect(axial.width).toBe(32);
    expect(axial.height).toBe(32);
    expect(axial.rgba.byteLength).toBe(32 * 32 * 4);

    const coronal = renderSliceRgba(vol, "coronal", 16, vol.stats.defaultWindow, "hot");
    expect(coronal.width).toBe(32);
    expect(coronal.height).toBe(24);

    const sagittal = renderSliceRgba(vol, "sagittal", 16, vol.stats.defaultWindow, "grayscale");
    expect(sagittal.width).toBe(32);
    expect(sagittal.height).toBe(24);

    const composite = renderTriPlanarCompositeRgba(
      vol,
      { axial: 12, coronal: 16, sagittal: 16 },
      vol.stats.defaultWindow,
      "grayscale",
      0,
      600,
    );
    expect(composite.width).toBeGreaterThan(200);
    expect(composite.height).toBeGreaterThan(64);
    expect(composite.data.byteLength).toBe(composite.width * composite.height * 4);
  });
});

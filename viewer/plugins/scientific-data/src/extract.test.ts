// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import { describe, expect, it } from "vitest";
import extractor from "./extract";
import { renderHeatmapRgba } from "./heatmap-render";

const EXAMPLES = resolve(process.cwd(), "examples");

function contextFor(name: string) {
  const bytes = new Uint8Array(readFileSync(resolve(EXAMPLES, name)));
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([bytes], name),
    vendor: createNodeVendorAssets(),
    signal: new AbortController().signal,
  };
}

describe("scientific-data ./extract", () => {
  it("passes extractor compliance on HDF5, NetCDF and MATLAB samples", async () => {
    await assertExtractorCompliance(extractor, [
      { name: "climate.h5", filePath: resolve(EXAMPLES, "climate.h5"), targetId: "dataset:/sensors/temperature", filter: "15.3", smallMaxBytes: 300, invalidBytes: readFileSync(resolve(EXAMPLES, "disguised-text.h5")) },
      { name: "ocean-v4.nc4", filePath: resolve(EXAMPLES, "ocean-v4.nc4"), targetId: "dataset:/sst" },
      { name: "ocean-grid.nc", filePath: resolve(EXAMPLES, "ocean-grid.nc"), targetId: "dataset:/temp", filter: "temp" },
      { name: "experiment.mat", filePath: resolve(EXAMPLES, "experiment.mat"), targetId: "dataset:/signal", smallMaxBytes: 120 },
    ]);
  }, 30_000);

  it("lists the HDF5 tree as targets and pages N-d values by 2D slice rows", async () => {
    const context = contextFor("climate.h5");
    const inspected = await extractor.inspect(context);
    expect(inspected.metadata).toMatchObject({ format: "hdf5", groups: 2, datasets: 3, attributes: { title: "Synthetic Climate Grid" } });
    expect(inspected.targets.map((t) => t.id)).toEqual([
      "summary",
      "group:/grid",
      "dataset:/grid/elevation",
      "dataset:/grid/station_ids",
      "group:/sensors",
      "dataset:/sensors/temperature",
    ]);

    const first = await extractor.read(context, { target: "dataset:/sensors/temperature", maxBytes: 2_000 });
    expect(first.content).toContain("- filters: deflate");
    expect(first.content).toContain("- units (string (S)): degC");
    expect(first.content).toContain("| [0, 0, :] | 15 | 15.30000019 |");

    const rows: string[] = [];
    let cursor = first.nextCursor;
    while (cursor) {
      const page = await extractor.read(context, { target: "dataset:/sensors/temperature", cursor, maxBytes: 600 });
      expect(page.content).not.toContain("# Dataset");
      rows.push(...page.content.split("\n").slice(2).map((line) => line.split(" | ")[0]));
      cursor = page.nextCursor;
    }
    expect(rows.at(-1)).toBe("| [1, 7, :]");
  });

  it("reads NetCDF classic dimensions and MATLAB struct groups through the same targets", async () => {
    const nc = contextFor("ocean-grid.nc");
    expect((await extractor.inspect(nc)).metadata).toMatchObject({ dimensions: { time: "3 (unlimited)", lat: 4, lon: 5 } });
    expect((await extractor.read(nc, { target: "dataset:/lat", maxBytes: 4_000 })).content).toContain("| [3] | 30 |");

    const mat = contextFor("experiment.mat");
    expect((await extractor.read(mat, { target: "group:/meta", maxBytes: 4_000 })).content).toContain("instrument");
    expect((await extractor.read(mat, { target: "dataset:/meta/instrument", maxBytes: 4_000 })).content).toContain("| [0, :] | Spectrometer-A |");
    expect((await extractor.read(mat, { target: "dataset:/phasor", maxBytes: 4_000 })).content).toContain("| [0, :] | 1 + 2i | 3 - 4i |");
    await expect(extractor.read(mat, { target: "group:/signal", maxBytes: 4_000 })).rejects.toMatchObject({ code: "target-not-found" });
  });

  it("renders 2D heatmap slices for HDF5, NetCDF-4, NetCDF Classic and MATLAB datasets", async () => {
    const h5 = contextFor("climate.h5");
    // Default target picks the first 2D+ numeric dataset in tree order (/grid/elevation, 12x16).
    const defaultImg = await extractor.renderImage!(h5, { maxDimension: 64 });
    expect(defaultImg.width).toBe(16);
    expect(defaultImg.height).toBe(12);
    expect(defaultImg.data.byteLength).toBe(16 * 12 * 4);

    // Explicit 3D dataset target and slice index selection (/sensors/temperature, 2x8x10 -> 8x10 slices).
    const slice0 = await extractor.renderImage!(h5, { target: "dataset:/sensors/temperature", maxDimension: 64 });
    const slice1 = await extractor.renderImage!(h5, { target: "dataset:/sensors/temperature:1", maxDimension: 64 });
    expect(slice0.width).toBe(10);
    expect(slice0.height).toBe(8);
    expect(slice1.width).toBe(10);
    expect(slice1.height).toBe(8);
    expect(slice1.data.byteLength).toBe(10 * 8 * 4);

    // Bare dataset path and maxDimension downscaling.
    const scaled = await extractor.renderImage!(h5, { target: "/grid/elevation", maxDimension: 6 });
    expect(scaled.width).toBeLessThanOrEqual(6);
    expect(scaled.height).toBeLessThanOrEqual(6);

    // NetCDF-4 (6x8) and NetCDF Classic (3x4x5).
    const nc4 = contextFor("ocean-v4.nc4");
    const sst = await extractor.renderImage!(nc4, { target: "dataset:/sst", maxDimension: 64 });
    expect(sst.width).toBe(8);
    expect(sst.height).toBe(6);

    const nc = contextFor("ocean-grid.nc");
    const nc0 = await extractor.renderImage!(nc, { target: "dataset:/temp", maxDimension: 64 });
    const nc2 = await extractor.renderImage!(nc, { target: "dataset:/temp:2", maxDimension: 64 });
    expect(nc0.width).toBe(5);
    expect(nc0.height).toBe(4);
    expect(nc2.width).toBe(5);
    expect(nc2.height).toBe(4);

    // Non-finite values map to neutral gray [64, 64, 64, 255].
    const nanImg = renderHeatmapRgba({
      width: 2,
      height: 1,
      data: new Float64Array([Number.NaN, 10]),
      min: 10,
      max: 10,
      finiteCount: 1,
      strideRow: 1,
      strideCol: 1,
      sourceRows: 1,
      sourceCols: 2,
    });
    expect(Array.from(nanImg.data.slice(0, 4))).toEqual([64, 64, 64, 255]);
    expect(nanImg.data[7]).toBe(255);

    // MATLAB Level 5 (2D real, 3D slice, complex magnitude, sparse).
    const mat = contextFor("experiment.mat");
    const signal = await extractor.renderImage!(mat, { target: "dataset:/signal", maxDimension: 64 });
    expect(signal.width).toBeGreaterThan(0);
    expect(signal.height).toBeGreaterThan(0);
    const vol1 = await extractor.renderImage!(mat, { target: "dataset:/volume:1", maxDimension: 64 });
    expect(vol1.width).toBeGreaterThan(0);
    const phasor = await extractor.renderImage!(mat, { target: "dataset:/phasor", maxDimension: 64 });
    expect(phasor.width).toBeGreaterThan(0);
    const sparse = await extractor.renderImage!(mat, { target: "dataset:/weights", maxDimension: 64 });
    expect(sparse.width).toBeGreaterThan(0);

    // Validation & error cases.
    for (const badTarget of [
      "summary",
      "group:/grid",
      "dataset:/grid/station_ids",
      "dataset:/sensors/temperature:99",
      "dataset:/grid/elevation:0",
      "dataset:/missing",
    ]) {
      await expect(extractor.renderImage!(h5, { target: badTarget, maxDimension: 64 })).rejects.toMatchObject({
        code: "target-not-found",
      });
    }
    await expect(extractor.renderImage!(nc, { target: "dataset:/lat", maxDimension: 64 })).rejects.toMatchObject({
      code: "target-not-found",
    });
    await expect(extractor.renderImage!(mat, { target: "dataset:/label", maxDimension: 64 })).rejects.toMatchObject({
      code: "target-not-found",
    });
    await expect(extractor.renderImage!(h5, { maxDimension: 0 })).rejects.toMatchObject({
      code: "invalid-argument",
    });
  });
});

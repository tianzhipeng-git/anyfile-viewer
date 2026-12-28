import { describe, expect, it } from "vitest";
import {
  GRAYSCALE_STOPS,
  HEATMAP_PALETTES,
  sampleStops,
  sampleStopsFloat,
  stretchRgb32f,
  stretchRgba8,
  VIRIDIS_FLOAT_STOPS,
} from "./colormap";

describe("colormap", () => {
  it("samples 0–255 stop lists with clamped interpolation", () => {
    expect(sampleStops(GRAYSCALE_STOPS, 0)).toEqual([0, 0, 0]);
    expect(sampleStops(GRAYSCALE_STOPS, 1)).toEqual([255, 255, 255]);
    expect(sampleStops(GRAYSCALE_STOPS, 0.5)).toEqual([128, 128, 128]);
    expect(sampleStops(GRAYSCALE_STOPS, -1)).toEqual([0, 0, 0]);
    expect(sampleStops(GRAYSCALE_STOPS, 2)).toEqual([255, 255, 255]);
    expect(sampleStops(HEATMAP_PALETTES.viridis, 0)).toEqual([68, 1, 84]);
    expect(sampleStops(HEATMAP_PALETTES.viridis, 1)).toEqual([253, 231, 37]);
  });

  it("writes float stops into a Float32Array", () => {
    const out = new Float32Array(3);
    sampleStopsFloat(VIRIDIS_FLOAT_STOPS, 0, out, 0);
    expect(out[0]).toBeCloseTo(0.267, 5);
    expect(out[1]).toBeCloseTo(0.005, 5);
    expect(out[2]).toBeCloseTo(0.329, 5);
    sampleStopsFloat(VIRIDIS_FLOAT_STOPS, 1, out, 0);
    expect(out[0]).toBeCloseTo(0.993, 5);
    expect(out[1]).toBeCloseTo(0.906, 5);
    expect(out[2]).toBeCloseTo(0.144, 5);
    sampleStopsFloat(VIRIDIS_FLOAT_STOPS, 0.5, out, 0);
    expect(out[0]).toBeGreaterThan(0.1);
    expect(out[0]).toBeLessThan(0.6);
  });

  it("stretches scalar values into RGBA8, honouring the non-finite colour", () => {
    const data = stretchRgba8([0, 50, 100], 0, 100, GRAYSCALE_STOPS);
    expect(Array.from(data)).toEqual([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]);

    const withNan = stretchRgba8([Number.NaN, 100], 0, 100, GRAYSCALE_STOPS, [64, 64, 64]);
    expect(Array.from(withNan.slice(0, 4))).toEqual([64, 64, 64, 255]);

    const flat = stretchRgba8([5, 5], 5, 5, HEATMAP_PALETTES.viridis);
    expect(Array.from(flat.slice(0, 3))).toEqual(sampleStops(HEATMAP_PALETTES.viridis, 0.5));
  });

  it("stretches scalar values into Float32 RGB for vertex colors", () => {
    const rgb = stretchRgb32f([0, 100], 0, 100, VIRIDIS_FLOAT_STOPS);
    expect(rgb).toHaveLength(6);
    expect(rgb[0]).toBeCloseTo(0.267, 5);
    expect(rgb[1]).toBeCloseTo(0.005, 5);
    expect(rgb[2]).toBeCloseTo(0.329, 5);
    expect(rgb[3]).toBeCloseTo(0.993, 5);
    expect(rgb[4]).toBeCloseTo(0.906, 5);
    expect(rgb[5]).toBeCloseTo(0.144, 5);
  });
});

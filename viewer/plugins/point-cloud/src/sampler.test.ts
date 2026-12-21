import { expect, it } from "vitest";
import { PointSampler } from "./sampler";
it("keeps a bounded representative sample and rebases before float conversion", () => {
  const sampler = new PointSampler(100);
  for (let i = 0; i < 10000; i++) sampler.add(1e9 + i / 1000, 0, 0);
  const result = sampler.snapshot(); expect(result.count).toBe(10000); expect(result.positions.length).toBe(300);
  expect(Math.max(...result.positions)).toBeLessThan(10); expect(result.origin[0]).toBeGreaterThanOrEqual(1e9);
});
it("rejects nonfinite points", () => expect(() => new PointSampler().add(NaN, 0, 0)).toThrow());
it("normalizes RGB colors and tracks intensity range, omitting uniform/zero attributes", () => {
  const s8 = new PointSampler(10);
  s8.add(0, 0, 0, [255, 128, 0], 10);
  s8.add(1, 0, 0, [0, 255, 255], 50);
  const snap8 = s8.snapshot();
  expect(snap8.colors?.[0]).toBeCloseTo(1, 4);
  expect(snap8.colors?.[1]).toBeCloseTo(128 / 255, 4);
  expect(snap8.colors?.[2]).toBeCloseTo(0, 4);
  expect(snap8.intensityRange).toEqual([10, 50]);

  const s16 = new PointSampler(10);
  s16.add(0, 0, 0, [65535, 0, 32768], 5);
  s16.add(1, 0, 0, [0, 65535, 0], 5);
  const snap16 = s16.snapshot();
  expect(snap16.colors?.[0]).toBeCloseTo(1, 4);
  expect(snap16.colors?.[2]).toBeCloseTo(32768 / 65535, 4);
  expect(snap16.intensities).toBeUndefined();

  const zeroRgb = new PointSampler(10);
  zeroRgb.add(0, 0, 0, [0, 0, 0], 0);
  expect(zeroRgb.snapshot().colors).toBeUndefined();
});

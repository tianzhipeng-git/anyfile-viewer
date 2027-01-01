/**
 * Zero-dependency scalar colormaps and stretch helpers shared by `scientific-data`,
 * `point-cloud` and `fits`.
 *
 * - `sampleStops` interpolates a 0–255 stop list at a normalized `t` (for the RGBA8 path).
 * - `sampleStopsFloat` writes a 0–1 float stop list into a Float32Array (for WebGL vertex colors).
 * - `stretchRgba8` maps a scalar array into RGBA8 through a stop list with a linear min–max stretch.
 * - `stretchRgb32f` maps a scalar array into Float32 RGB (0–1) for vertex colors.
 */

export type RgbStop = readonly [number, number, number];

/** A stop list of 0–255 RGB triplets. */
export type Rgb8Stops = readonly RgbStop[];

/** A stop list of 0–1 float RGB triplets. */
export type RgbFloatStops = readonly RgbStop[];

/** Linearly interpolates a 0–255 stop list at normalized `t` (clamped to 0–1). */
export function sampleStops(stops: Rgb8Stops, t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx];
  const b = stops[idx + 1];
  return [
    Math.round(a[0] + (b[0] - a[0]) * frac),
    Math.round(a[1] + (b[1] - a[1]) * frac),
    Math.round(a[2] + (b[2] - a[2]) * frac),
  ];
}

/** Writes a 0–1 float stop list at normalized `t` (clamped) into `out` at `offset`. */
export function sampleStopsFloat(stops: RgbFloatStops, t: number, out: Float32Array, offset: number): void {
  const clamped = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx];
  const b = stops[idx + 1];
  out[offset] = a[0] + (b[0] - a[0]) * frac;
  out[offset + 1] = a[1] + (b[1] - a[1]) * frac;
  out[offset + 2] = a[2] + (b[2] - a[2]) * frac;
}

/**
 * Linear min–max stretch of `values` into RGBA8, sampling `stops` at each normalized value.
 * Non-finite values are written as `nonFinite` grey (default `[0,0,0]`), then alpha 255.
 */
export function stretchRgba8(
  values: ArrayLike<number>,
  min: number,
  max: number,
  stops: Rgb8Stops,
  nonFinite: RgbStop = [0, 0, 0],
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(values.length * 4);
  const span = max - min;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    const off = i * 4;
    if (!Number.isFinite(value)) {
      out[off] = nonFinite[0];
      out[off + 1] = nonFinite[1];
      out[off + 2] = nonFinite[2];
      out[off + 3] = 255;
      continue;
    }
    const t = span > 0 ? (value - min) / span : 0.5;
    const [r, g, b] = sampleStops(stops, t);
    out[off] = r;
    out[off + 1] = g;
    out[off + 2] = b;
    out[off + 3] = 255;
  }
  return out;
}

/** Linear min–max stretch of `values` into Float32 RGB (0–1) through `stops`, for vertex colors. */
export function stretchRgb32f(
  values: ArrayLike<number>,
  min: number,
  max: number,
  stops: RgbFloatStops,
  missingT = 0.5,
): Float32Array {
  const out = new Float32Array(values.length * 3);
  const span = max - min;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    const t = Number.isFinite(value) && span > 0 ? (value - min) / span : missingT;
    sampleStopsFloat(stops, t, out, i * 3);
  }
  return out;
}

/** Monotone grey stop list used for the FITS auto-stretch. */
export const GRAYSCALE_STOPS: Rgb8Stops = [
  [0, 0, 0],
  [255, 255, 255],
];

/** 8-stop Viridis-inspired 0–1 float stops for WebGL (dark purple → blue → teal → green → yellow). */
export const VIRIDIS_FLOAT_STOPS: RgbFloatStops = [
  [0.267, 0.005, 0.329],
  [0.283, 0.141, 0.458],
  [0.254, 0.265, 0.53],
  [0.191, 0.407, 0.556],
  [0.128, 0.567, 0.551],
  [0.208, 0.718, 0.473],
  [0.565, 0.844, 0.263],
  [0.993, 0.906, 0.144],
];

/** The 0–255 stop lists used by the `scientific-data` heatmap viewer. */
export const HEATMAP_PALETTES: Record<"viridis" | "grayscale" | "inferno" | "coolwarm", Rgb8Stops> = {
  viridis: [
    [68, 1, 84],
    [59, 82, 139],
    [33, 145, 140],
    [94, 201, 98],
    [253, 231, 37],
  ],
  grayscale: [
    [12, 12, 14],
    [128, 128, 128],
    [248, 248, 248],
  ],
  inferno: [
    [0, 0, 4],
    [87, 16, 110],
    [188, 55, 84],
    [249, 142, 9],
    [252, 255, 164],
  ],
  coolwarm: [
    [59, 76, 192],
    [141, 176, 254],
    [221, 221, 221],
    [244, 154, 123],
    [180, 4, 38],
  ],
};

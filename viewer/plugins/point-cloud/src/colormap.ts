export type PointColorMode = "rgb" | "intensity" | "elevation" | "solid";

// 8-stop Viridis-inspired perceptual colormap (dark purple -> blue -> teal -> green -> yellow).
const PALETTE: readonly [number, number, number][] = [
  [0.267, 0.005, 0.329],
  [0.283, 0.141, 0.458],
  [0.254, 0.265, 0.530],
  [0.191, 0.407, 0.556],
  [0.128, 0.567, 0.551],
  [0.208, 0.718, 0.473],
  [0.565, 0.844, 0.263],
  [0.993, 0.906, 0.144],
];

function samplePalette(t: number, out: Float32Array, offset: number) {
  const clamped = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const scaled = clamped * (PALETTE.length - 1);
  const idx = Math.min(PALETTE.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = PALETTE[idx];
  const b = PALETTE[idx + 1];
  out[offset] = a[0] + (b[0] - a[0]) * frac;
  out[offset + 1] = a[1] + (b[1] - a[1]) * frac;
  out[offset + 2] = a[2] + (b[2] - a[2]) * frac;
}

export function buildVertexColors(
  positions: Float32Array,
  mode: PointColorMode,
  colors?: Float32Array,
  intensities?: Float32Array,
  intensityRange?: [number, number],
): Float32Array | null {
  const count = Math.floor(positions.length / 3);
  if (count === 0 || mode === "solid") return null;

  if (mode === "rgb") {
    return colors && colors.length >= count * 3 ? colors.subarray(0, count * 3) : null;
  }

  if (mode === "intensity") {
    if (!intensities || intensities.length < count || !intensityRange) return null;
    const [min, max] = intensityRange;
    const span = max - min;
    const out = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const t = span > 0 ? (intensities[i] - min) / span : 0.5;
      samplePalette(t, out, i * 3);
    }
    return out;
  }

  // Elevation (Z axis)
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 2; i < count * 3; i += 3) {
    const z = positions[i];
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const span = maxZ - minZ;
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const z = positions[i * 3 + 2];
    const t = span > 0 ? (z - minZ) / span : 0.5;
    samplePalette(t, out, i * 3);
  }
  return out;
}

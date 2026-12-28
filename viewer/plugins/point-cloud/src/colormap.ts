import { sampleStopsFloat, VIRIDIS_FLOAT_STOPS } from "@anyfile/viewer-rendering/colormap";

export type PointColorMode = "rgb" | "intensity" | "elevation" | "solid";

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
      sampleStopsFloat(VIRIDIS_FLOAT_STOPS, t, out, i * 3);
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
    sampleStopsFloat(VIRIDIS_FLOAT_STOPS, t, out, i * 3);
  }
  return out;
}

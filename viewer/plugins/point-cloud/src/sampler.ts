export interface PointSampleRecord {
  x: number;
  y: number;
  z: number;
  rgb?: [number, number, number];
  intensity?: number;
}

export interface PointSamplerSnapshot {
  count: number;
  origin: [number, number, number];
  positions: Float32Array;
  colors?: Float32Array;
  intensities?: Float32Array;
  intensityRange?: [number, number];
}

export class PointSampler {
  readonly positions: Float64Array;
  count = 0;
  private origin: [number, number, number] = [0, 0, 0];
  private state = 123456789;
  private colors?: Float32Array;
  private intensities?: Float32Array;
  private maxColor = 0;
  private minIntensity = Infinity;
  private maxIntensity = -Infinity;

  constructor(readonly capacity = 200_000) {
    this.positions = new Float64Array(capacity * 3);
  }

  add(x: number, y: number, z: number, rgb?: [number, number, number], intensity?: number) {
    if (![x, y, z].every(Number.isFinite)) throw new Error("Invalid point");
    if (!this.count) this.origin = [x, y, z];
    const count = ++this.count;
    this.state ^= this.state << 13;
    this.state ^= this.state >>> 17;
    this.state ^= this.state << 5;
    const index = count <= this.capacity ? count - 1 : Math.floor(((this.state >>> 0) / 4294967296) * count);

    if (rgb) {
      const [r, g, b] = rgb;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        if (r > this.maxColor) this.maxColor = r;
        if (g > this.maxColor) this.maxColor = g;
        if (b > this.maxColor) this.maxColor = b;
        if (index < this.capacity) {
          if (!this.colors) this.colors = new Float32Array(this.capacity * 3);
          const off = index * 3;
          this.colors[off] = r;
          this.colors[off + 1] = g;
          this.colors[off + 2] = b;
        }
      }
    }

    if (intensity !== undefined && Number.isFinite(intensity)) {
      if (intensity < this.minIntensity) this.minIntensity = intensity;
      if (intensity > this.maxIntensity) this.maxIntensity = intensity;
      if (index < this.capacity) {
        if (!this.intensities) this.intensities = new Float32Array(this.capacity);
        this.intensities[index] = intensity;
      }
    }

    if (index < this.capacity) {
      this.positions.set([x, y, z], index * 3);
    }
  }

  get hasColor(): boolean {
    return Boolean(this.colors && this.maxColor > 0);
  }

  get hasIntensity(): boolean {
    return Boolean(this.intensities && Number.isFinite(this.minIntensity) && this.maxIntensity > this.minIntensity);
  }

  private colorScale(): number {
    if (this.maxColor > 255) return 65535;
    if (this.maxColor > 1) return 255;
    return 1;
  }

  snapshot(): PointSamplerSnapshot {
    const n = Math.min(this.count, this.capacity);
    const points = this.positions.subarray(0, n * 3);
    const origin: [number, number, number] = [this.origin[0], this.origin[1], this.origin[2]];
    const positions = Float32Array.from(points, (value, i) => value - origin[i % 3]);

    let colors: Float32Array | undefined;
    if (this.colors && this.maxColor > 0) {
      const scale = this.colorScale();
      colors = new Float32Array(n * 3);
      for (let i = 0; i < n * 3; i++) {
        colors[i] = Math.max(0, Math.min(1, this.colors[i] / scale));
      }
    }

    let intensities: Float32Array | undefined;
    let intensityRange: [number, number] | undefined;
    if (this.intensities && Number.isFinite(this.minIntensity) && this.maxIntensity > this.minIntensity) {
      intensities = this.intensities.slice(0, n);
      intensityRange = [this.minIntensity, this.maxIntensity];
    }

    return {
      count: this.count,
      origin,
      positions,
      ...(colors ? { colors } : {}),
      ...(intensities && intensityRange ? { intensities, intensityRange } : {}),
    };
  }

  sampleRecords(): PointSampleRecord[] {
    const n = Math.min(this.count, this.capacity);
    const hasRgb = this.hasColor;
    const scale = hasRgb ? this.colorScale() : 1;
    const hasInt = this.hasIntensity;
    const out: PointSampleRecord[] = [];
    for (let i = 0; i < n; i++) {
      const off = i * 3;
      const record: PointSampleRecord = {
        x: this.positions[off],
        y: this.positions[off + 1],
        z: this.positions[off + 2],
      };
      if (hasRgb && this.colors) {
        record.rgb = [
          Math.round(Math.max(0, Math.min(1, this.colors[off] / scale)) * 255),
          Math.round(Math.max(0, Math.min(1, this.colors[off + 1] / scale)) * 255),
          Math.round(Math.max(0, Math.min(1, this.colors[off + 2] / scale)) * 255),
        ];
      }
      if (hasInt && this.intensities) {
        record.intensity = this.intensities[i];
      }
      out.push(record);
    }
    return out;
  }
}

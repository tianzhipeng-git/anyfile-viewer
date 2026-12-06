import type {
  ColormapId,
  VolumeData,
  VolumePlane,
  WindowLevel,
} from "./types";

export interface RenderedSlice {
  readonly width: number;
  readonly height: number;
  /** Physical pixel aspect ratio (pixelWidth / pixelHeight) for non-isotropic voxels. */
  readonly aspectX: number;
  readonly aspectY: number;
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
}

const COLORMAP_STOPS: Readonly<Record<ColormapId, readonly (readonly [number, number, number])[]>> = {
  grayscale: [
    [0, 0, 0],
    [255, 255, 255],
  ],
  viridis: [
    [68, 1, 84],
    [59, 82, 139],
    [33, 145, 140],
    [94, 201, 98],
    [253, 231, 37],
  ],
  hot: [
    [0, 0, 0],
    [175, 0, 0],
    [255, 128, 0],
    [255, 255, 0],
    [255, 255, 255],
  ],
  turbo: [
    [48, 18, 59],
    [66, 118, 238],
    [34, 207, 152],
    [217, 224, 54],
    [245, 108, 30],
    [122, 4, 3],
  ],
  bone: [
    [0, 0, 0],
    [84, 84, 116],
    [167, 199, 199],
    [255, 255, 255],
  ],
};

const lutCache = new Map<ColormapId, Uint8ClampedArray>();

export function getColormapLut(colormap: ColormapId): Uint8ClampedArray {
  const cached = lutCache.get(colormap);
  if (cached) return cached;

  const stops = COLORMAP_STOPS[colormap];
  const lut = new Uint8ClampedArray(256 * 3);
  const segCount = stops.length - 1;

  for (let i = 0; i < 256; i += 1) {
    const t = i / 255;
    const pos = t * segCount;
    const idx = Math.min(segCount - 1, Math.floor(pos));
    const frac = pos - idx;
    const c0 = stops[idx];
    const c1 = stops[idx + 1];
    lut[i * 3] = Math.round(c0[0] + (c1[0] - c0[0]) * frac);
    lut[i * 3 + 1] = Math.round(c0[1] + (c1[1] - c0[1]) * frac);
    lut[i * 3 + 2] = Math.round(c0[2] + (c1[2] - c0[2]) * frac);
  }

  lutCache.set(colormap, lut);
  return lut;
}

export function getPlaneSliceCount(volume: VolumeData, plane: VolumePlane): number {
  const [nx, ny, nz] = volume.dims;
  switch (plane) {
    case "axial": return nz;
    case "coronal": return ny;
    case "sagittal": return nx;
  }
}

export function getPlaneDimensions(
  volume: VolumeData,
  plane: VolumePlane,
): { readonly width: number; readonly height: number; readonly aspectX: number; readonly aspectY: number } {
  const [nx, ny, nz] = volume.dims;
  const [sx, sy, sz] = volume.spacing;
  switch (plane) {
    case "axial":
      return { width: nx, height: ny, aspectX: sx, aspectY: sy };
    case "coronal":
      return { width: nx, height: nz, aspectX: sx, aspectY: sz };
    case "sagittal":
      return { width: ny, height: nz, aspectX: sy, aspectY: sz };
  }
}

/**
 * Renders a single orthogonal slice (axial, coronal, or sagittal) to an RGBA8 pixel buffer.
 * Display orientation follows neurological/radiological screen convention:
 * - Axial (Z): X left→right, Y top→bottom (flipped so anterior is up)
 * - Coronal (Y): X left→right, Z bottom→top (superior is up)
 * - Sagittal (X): Y left→right, Z bottom→top (superior is up)
 */
export function renderSliceRgba(
  volume: VolumeData,
  plane: VolumePlane,
  sliceIndex: number,
  windowLevel: WindowLevel,
  colormap: ColormapId = "grayscale",
  timeIndex = 0,
): RenderedSlice {
  const [nx, ny, nz] = volume.dims;
  const { width, height, aspectX, aspectY } = getPlaneDimensions(volume, plane);
  const ct = Math.max(0, Math.min(volume.dimT - 1, Math.floor(timeIndex)));
  const maxSlice = getPlaneSliceCount(volume, plane) - 1;
  const clampedSlice = Math.max(0, Math.min(maxSlice, Math.floor(sliceIndex)));

  const rgba = new Uint8ClampedArray(width * height * 4);
  const lut = getColormapLut(colormap);
  const low = windowLevel.center - windowLevel.width / 2;
  const invWidth = windowLevel.width > 0 ? 255 / windowLevel.width : 0;
  const { voxels, components, slope, intercept } = volume;
  const timeOffset = ct * nx * ny * nz;

  for (let py = 0; py < height; py += 1) {
    for (let px = 0; px < width; px += 1) {
      let vx: number;
      let vy: number;
      let vz: number;

      if (plane === "axial") {
        vx = px;
        vy = ny - 1 - py;
        vz = clampedSlice;
      } else if (plane === "coronal") {
        vx = px;
        vy = clampedSlice;
        vz = nz - 1 - py;
      } else {
        vx = clampedSlice;
        vy = px;
        vz = nz - 1 - py;
      }

      const voxelIdx = timeOffset + (vz * ny + vy) * nx + vx;
      const outIdx = (py * width + px) * 4;

      if (components === 1) {
        const val = voxels[voxelIdx] * slope + intercept;
        let mapped = 0;
        if (Number.isFinite(val)) {
          const scaled = (val - low) * invWidth;
          mapped = scaled <= 0 ? 0 : scaled >= 255 ? 255 : Math.round(scaled);
        }
        rgba[outIdx] = lut[mapped * 3];
        rgba[outIdx + 1] = lut[mapped * 3 + 1];
        rgba[outIdx + 2] = lut[mapped * 3 + 2];
        rgba[outIdx + 3] = 255;
      } else {
        const base = voxelIdx * components;
        rgba[outIdx] = voxels[base];
        rgba[outIdx + 1] = voxels[base + 1];
        rgba[outIdx + 2] = voxels[base + 2];
        rgba[outIdx + 3] = components === 4 ? voxels[base + 3] : 255;
      }
    }
  }

  return { width, height, aspectX, aspectY, rgba };
}

function blitNearest(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dst: Uint8ClampedArray,
  dstW: number,
  dstX: number,
  dstY: number,
  drawW: number,
  drawH: number,
): void {
  for (let y = 0; y < drawH; y += 1) {
    const sy = Math.min(srcH - 1, Math.floor((y * srcH) / drawH));
    for (let x = 0; x < drawW; x += 1) {
      const sx = Math.min(srcW - 1, Math.floor((x * srcW) / drawW));
      const si = (sy * srcW + sx) * 4;
      const di = ((dstY + y) * dstW + (dstX + x)) * 4;
      dst[di] = src[si];
      dst[di + 1] = src[si + 1];
      dst[di + 2] = src[si + 2];
      dst[di + 3] = src[si + 3];
    }
  }
}

/**
 * Renders a clean 3-panel horizontal composite (Axial | Coronal | Sagittal) into an RGBA8 image.
 * Used for Agent `renderImage` and headless/offscreen `captureImage`.
 */
export function renderTriPlanarCompositeRgba(
  volume: VolumeData,
  slices: { readonly axial: number; readonly coronal: number; readonly sagittal: number },
  windowLevel: WindowLevel,
  colormap: ColormapId = "grayscale",
  timeIndex = 0,
  maxDimension = 1200,
): { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray<ArrayBuffer> } {
  const planes: readonly { readonly plane: VolumePlane; readonly index: number }[] = [
    { plane: "axial", index: slices.axial },
    { plane: "coronal", index: slices.coronal },
    { plane: "sagittal", index: slices.sagittal },
  ];

  const gap = 8;
  const panelSize = Math.max(64, Math.min(384, Math.floor((maxDimension - gap * 4) / 3)));
  const totalWidth = panelSize * 3 + gap * 4;
  const totalHeight = panelSize + gap * 2;
  const out = new Uint8ClampedArray(totalWidth * totalHeight * 4);

  // Fill dark neutral background (#111418)
  for (let i = 0; i < out.length; i += 4) {
    out[i] = 17;
    out[i + 1] = 20;
    out[i + 2] = 24;
    out[i + 3] = 255;
  }

  planes.forEach(({ plane, index }, idx) => {
    const rendered = renderSliceRgba(volume, plane, index, windowLevel, colormap, timeIndex);
    const physW = rendered.width * rendered.aspectX;
    const physH = rendered.height * rendered.aspectY;
    const scale = Math.min(panelSize / physW, panelSize / physH);
    const drawW = Math.max(1, Math.round(physW * scale));
    const drawH = Math.max(1, Math.round(physH * scale));
    const cellX = gap + idx * (panelSize + gap);
    const cellY = gap;
    const dstX = cellX + Math.floor((panelSize - drawW) / 2);
    const dstY = cellY + Math.floor((panelSize - drawH) / 2);
    blitNearest(rendered.rgba, rendered.width, rendered.height, out, totalWidth, dstX, dstY, drawW, drawH);
  });

  return { width: totalWidth, height: totalHeight, data: out };
}

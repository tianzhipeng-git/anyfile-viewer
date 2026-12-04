# Medical & Scientific Volume Viewer (`@anyfile/medical-volume-viewer`)

Local tri-planar (MPR) viewer and Agent extractor for NIfTI (`.nii`, `.nii.gz`) and NRRD (`.nrrd`, `.nhdr`) 3D/4D medical and scientific volumes.

## Capabilities

- **Formats**:
  - NIfTI-1 (`n+1`, little/big-endian) and NIfTI-2 (`n+2`, little/big-endian), uncompressed `.nii` and gzip-compressed `.nii.gz`.
  - NRRD (`NRRD0001`–`NRRD0005`) with `raw`, `gzip`/`gz`, and `ascii`/`txt` encodings, inline or detached `.nhdr` data files (via optional workspace access).
- **Data types**: `int8`, `uint8`, `int16`, `uint16`, `int32`, `uint32`, `int64`, `uint64`, `float32`, `float64`, `rgb24`, and `rgba32`; applies NIfTI `scl_slope` / `scl_inter` rescaling.
- **Web UI**:
  - Synchronized tri-planar orthogonal MPR view (Axial, Coronal, Sagittal) and single-plane focus mode.
  - Interactive crosshair click/drag navigation, mouse-wheel slice stepping, and 4D timepoint scrubbing.
  - Window/Level controls with auto (2–98% percentile), full-range, and clinical presets (Brain, Bone, Lung, Soft Tissue), plus scientific colormaps (`Grayscale`, `Viridis`, `Hot`, `Turbo`, `Bone`).
  - Real-time voxel `(i, j, k)`, physical `(x, y, z)` affine readout, intensity readout, and header metadata drawer.
- **Agent `./extract`**:
  - `inspect`: format, dimensions, voxel spacing, data type, intensity statistics, and renderable slice targets.
  - `read`: structured Markdown summary, affine matrix, and header metadata.
  - `renderImage`: pure-JS RGBA rendering of the tri-planar `mpr` composite or individual `axial` / `coronal` / `sagittal` slices (`plane:index`).

## Limits & Constraints

- Maximum input size: 256 MiB; maximum decompressed size: 512 MiB (enforced via bounded streaming `DecompressionStream`).
- Maximum volume size: 128M voxels; maximum slice side: 8,192 px.
- Detached NIfTI `.hdr`/`.img` pairs (`ni1`/`ni2`) and exotic NRRD encodings (`bzip2`, `hex`) are not decoded.
- Read-only 2D orthogonal slicing only; no 3D volume raycasting, segmentation, or oblique reslicing.

## Verification

```bash
pnpm test viewer/plugins/medical-volume
```

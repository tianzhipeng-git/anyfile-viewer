# @anyfile/scene-3d-viewer

Local read-only interactive viewer and Agent extractor for OpenUSD 3D scenes (`.usdz`, `.usd`, `.usda`, `.usdc`) and 3D Gaussian Splatting captures (`.splat`, `.spz`).

## Capabilities

- **OpenUSD (`.usdz` / `.usd` / `.usda` / `.usdc`)**:
  - Parses ASCII USDA and binary Crate USDC layers inside a cancellable Web Worker using Three.js `USDAParser` and `USDCParser`.
  - Extracts `.usdz` packages via a bounded ZIP reader (entry count, entry size, total size, and compression ratio guards) and validates embedded PNG/JPEG texture headers against pixel budgets before decoding.
  - Composes scenes into `@anyfile/rendering-3d` with orbit controls, free walk/fly navigation, standard views (Top/Front/Right/Iso), wireframe toggle, object visibility tree, and `captureImage()`.
  - Zero network requests: external/relative texture URLs are never fetched.
- **3D Gaussian Splatting (`.splat` / `.spz`)**:
  - Decodes standard 32-byte `.splat` and gzip-compressed Niantic `.spz` (versions 1, 2, and 3, including smallest-three quaternion unpacking) in a Web Worker with bounded decompression and origin rebasing.
  - Renders anisotropic 3D Gaussians via WebGL2 instanced quads, `RGBA32F` covariance textures, and per-viewpoint O(N) 16-bit counting depth sorting inside `@anyfile/rendering-3d`.
- **Agent `./extract`**:
  - `inspect` and `read` expose USD scene hierarchy, mesh/vertex/triangle counts, materials, textures, bounding boxes, and Gaussian splat statistics (`summary`, `hierarchy`, `materials`, `samples`).

## Budgets & Limitations

- Max input file size: 256 MiB.
- USDZ ZIP bounds: max 2,048 entries, 64 MiB per entry, 256 MiB total uncompressed, 200× compression ratio.
- Texture budget: PNG/JPEG only, max 16,384 px per side, 64 Mi total pixels.
- SPZ decompressed payload cap: 256 MiB; GPU splat cap: 2,000,000 splats (uniform stride sampling above cap); higher-order SH view-dependent lighting (degree ≥ 1) is not evaluated in WebGL.
- USD support covers `USDAParser`/`USDCParser`/`USDComposer` primitives and `UsdPreviewSurface` materials; physics, skeletal rigging, MaterialX, and external file references outside `.usdz` are not supported.

## Verification

```bash
pnpm test viewer/plugins/scene-3d
```

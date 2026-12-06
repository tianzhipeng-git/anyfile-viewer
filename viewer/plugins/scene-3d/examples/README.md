# Scene 3D & Gaussian Splatting Examples

All files in this directory are original, minimal, redistributable samples (MIT / CC0, created for this repository):

- `cube-scene.usda`: OpenUSD 1.0 ASCII scene containing an `Xform` root, a unit cube `Mesh` (8 vertices, 6 quad faces / 12 triangles), and a `UsdPreviewSurface` PBR material.
- `prism-scene.usdz`: AOUSD-compliant uncompressed ZIP `.usdz` archive containing `prism.usda` (a triangular prism mesh with UV coordinates) and an embedded 16×16 RGBA PNG checkerboard texture (`textures/checker.png`).
- `color-cloud.splat`: Standard 32-byte-per-splat 3D Gaussian Splatting file containing 256 colored anisotropic Gaussians arranged on a 3D torus.
- `color-cloud.spz`: Gzip-compressed Niantic SPZ v2 Gaussian Splatting file (`NGSP` header, 12-bit fixed-point positions, SH degree 0, antialiased flag) containing 128 colored Gaussians along a 3D helix.

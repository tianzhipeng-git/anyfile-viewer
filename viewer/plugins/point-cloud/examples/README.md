# Fixed fixtures

Project-authored tetrahedron / helix fixtures under Apache-2.0.
Regenerate from the repository root with `python3 scripts/generate-3d-examples.py`.
The small fixtures verify geometry, binary/compressed PCD decoding, and attribute coloring, not the full format specification.

- `helix.xyz`: 5,000-point ASCII XYZ helix.
- `helix.pcd`: 5,000-point `DATA ascii` PCD helix.
- `helix-binary.pcd`: 2,000-point `DATA binary` PCD helix with packed `rgb` (`U4`) and `intensity` (`F4`).
- `helix-compressed.pcd`: 2,000-point `DATA binary_compressed` (LZF planar SoA) PCD helix with float-packed `rgb` (`F4`) and `intensity` (`F4`).
- `helix.las`: LAS 1.2 point format 0 helix with survey-sized XYZ offsets. Its expected local extents are 2 × 2 × 4.999.

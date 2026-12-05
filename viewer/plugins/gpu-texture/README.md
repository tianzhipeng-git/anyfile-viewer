# `@anyfile/gpu-texture-viewer`

Local GPU texture viewer for **DDS** (`.dds`), **KTX 1.1** (`.ktx`), and **KTX 2.0** (`.ktx2`) textures.

## Capabilities

- **Containers**:
  - **DDS** (DX9 legacy `DDS_PIXELFORMAT` & DX10 `DDS_HEADER_DXT10`): 2D textures, mipmap chains, 6-face cubemaps, 2D texture arrays, and 3D volumes.
  - **KTX 1.1** (`.ktx`): little-endian and big-endian headers, OpenGL internal formats, mipmap chains, cubemaps, arrays, and key-value metadata.
  - **KTX 2.0** (`.ktx2`): Vulkan `VkFormat` mapping, level index random access, DFD sRGB/premultiplied-alpha flags, KVD key-value metadata, and None / Zstandard / ZLIB supercompression.
- **Pure TypeScript Decoders (Web Worker + Node `./extract`)**:
  - Block-compressed: **BC1 (DXT1)**, **BC2 (DXT3)**, **BC3 (DXT5)**, **BC4 (ATI1 UNORM/SNORM)**, **BC5 (ATI2 UNORM/SNORM)**, **BC6H (UF16/SF16 HDR)**, **BC7 (BPTC modes 0–7)**, **ETC1**, **ETC2 (RGB8 / RGB8A1 / RGBA8)**, **EAC (R11 / RG11)**.
  - Uncompressed & packed: `R8`/`RG8`/`RGB8`/`BGR8`/`RGBA8`/`BGRA8`/`ABGR8` (UNORM/sRGB/SNORM), `R16`/`RG16`/`RGBA16`, `R16F`/`RG16F`/`RGBA16F`, `R32F`/`RG32F`/`RGB32F`/`RGBA32F`, `RGB565`, `RGBA4444`, `RGB5A1`, `RGB10A2`, `R11G11B10F`, `RGB9E5`, `L8`/`A8`/`LA88`.
- **Interactive Inspection**:
  - Mipmap level switcher, cubemap face selector & 4×3 horizontal cross view, array layer and 3D depth slice navigation.
  - Channel inspection modes: `RGBA` (alpha checkerboard), `RGB` (opaque), `R`, `G`, `B`, `A`, and tangent-space `Normal (RG→XYZ)` reconstruction.
  - HDR exposure slider with ACES filmic tone mapping for BC6H / Float16 / Float32 / R11G11B10F / RGB9E5 textures.
  - Hover pixel coordinate and RGBA/HDR value readout, pan/zoom viewport, metadata drawer, and `captureImage()`.
- **Agent `./extract`**:
  - `inspect`, `read` (Markdown header, mipmap table, and KVD metadata), and pure-pixel `renderImage` (supports `mip:N`, `face:F`, `cubemap-cross`, `layer:L`, `depth:D`, and `channel:r|g|b|a|rgb|normal`).

## Limits & Limitations

- Input file size limit: 256 MiB; per-surface decoded pixel limit: 64 Mi pixels; maximum dimension: 16,384 px; decompressed mip level limit: 128 MiB.
- KTX2 BasisLZ (`supercompressionScheme = 1`) and Basis Universal / UASTC (`vkFormat = 0`) textures open as metadata-only previews (`level: 2`) without pixel transcoding.
- ASTC and PVRTC block formats are reported as metadata-only (`level: 2`).

## Dependencies

- `fzstd@0.1.1` (KTX2 Zstandard supercompression)
- `fflate@0.8.3` (KTX2 ZLIB supercompression)

## Verification

```bash
pnpm test viewer/plugins/gpu-texture
```

# GPU Texture Examples

Original synthetic GPU texture fixtures generated programmatically under the repository Apache-2.0 license.

| File | Format | Details |
|---|---|---|
| `checker-bc1-mipmaps.dds` | DDS (DX9) | 64×64 BC1 (`DXT1`), 7 mipmap levels (64×64 → 1×1) with distinct per-mip color palettes |
| `skybox-cubemap-rgba8.dds` | DDS (DX10) | 32×32 `DXGI_FORMAT_R8G8B8A8_UNORM`, 6-face cubemap (`+X`..`-Z`), 2 mipmap levels |
| `gradient-bc7.ktx2` | KTX 2.0 | 32×32 `VK_FORMAT_BC7_UNORM_BLOCK` (Mode 6), 2 mipmap levels, ZLIB supercompressed, with KVD metadata |
| `pattern-rgba8.ktx` | KTX 1.1 | 32×32 `GL_RGBA8`, 3 mipmap levels, semi-transparent alpha checker pattern, with KVD metadata |

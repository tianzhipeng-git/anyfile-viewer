# CorelDRAW Viewer (`@anyfile/coreldraw-viewer`)

Local, read-only viewer and structured extractor for CorelDRAW (`.cdr`, `.cdt`) and Corel Presentation Exchange (`.cmx`) vector drawings.

## Capabilities

- **Probe**: Inspects bounded header/tail slices for RIFF CorelDRAW (`RIFF....CDR*`), ZIP-based CorelDRAW X4+ (`content/riffData.cdr` / `content/root.dat`), legacy Waldo (`WL` with `.cdr`), and RIFF/RIFX `.cmx`. Rejects macOS `.cdr` disk images and disguised ZIP archives.
- **Web rendering**: Parses inside a terminable Web Worker using a source-built WebAssembly `libcdr` 0.1.11 + `librevenge` 0.0.5 + `lcms2` 2.20 runtime. Renders pages through `@anyfile/viewer-rendering/svg-paged` via isolated `<img>` to `<canvas>` rasterization with thumbnail sidebar, zoom/fit controls, and `captureImage({ target: "page:N" })`.
- **Agent extraction (`./extract`)**: Extracts format, page count, physical page sizes, group/primitive counts, document metadata, and per-page text blocks (`page:N` targets) with pagination and substring filtering.

## Runtime & Limits

- Runtime assets: `/vendor/libcdr/0.1.11-anyfile.1/` (`cdr.mjs`, `cdr.wasm`, `converters.dat`), built by `tools/libcdr-build/` and prepared by `scripts/prepare-cdr-assets.mjs`.
- Input size limit: 128 MiB
- Maximum pages: 512
- Maximum single-page SVG: 16 MiB; total SVG output: 64 MiB
- Maximum canvas render pixels: 4,000,000

## Limitations

- Complex CorelDRAW effects (live lenses, proprietary mesh fills, custom PostScript textures, or missing embedded fonts) may render with simplified appearance or system fallback fonts as supported by `libcdr` 0.1.11.
- Password-protected or unsupported proprietary extensions are rejected as invalid.

## Verification

```bash
pnpm test viewer/plugins/coreldraw
node tools/libcdr-build/smoke.mjs third_party/libcdr/0.1.11-anyfile.1 viewer/plugins/coreldraw/examples
```

# `@anyfile/publisher-viewer`

Local read-only viewer and structured text/metadata extractor for Microsoft Publisher (`.pub`) publications.

## Capabilities

- **Formats**: Microsoft Publisher binary publications (`.pub`, Publisher 97 through Publisher 2016/365).
- **Web viewer**: Multi-page document viewport (`@anyfile/viewer-rendering/paged`) with thumbnail sidebar, zoom, fit-width/fit-page, and `captureImage({ target: "page:N" })` PNG export.
- **Agent `./extract`**: Structured inspection (page count, page dimensions, drawing element/group counts, OLE document properties) and paginated Markdown text extraction per page (`page:1`..`page:N`) with case-insensitive filtering.
- **Safety & isolation**: Parsing runs inside a dedicated, terminable WebAssembly Worker (`libmspub` 0.1.6 + `librevenge` 0.0.5). Generated SVG is rasterized only through isolated `<img>` elements onto `<canvas>`, never injected into the DOM. Plain-text SSH `.pub` public keys are rejected in `probe()` by requiring the OLE2 compound-file header.

## Runtime & dependencies

- Source-built WASM runtime in `tools/libmspub-build/` → `third_party/libmspub/0.1.6-anyfile.1/` → `public/vendor/libmspub/0.1.6-anyfile.1/` (`same-origin`).
- Upstream libraries: `libmspub` 0.1.6 (MPL-2.0), `librevenge` 0.0.5 (MPL-2.0), ICU 68.2 converter subset (Unicode/ICU), Boost headers 1.83.0 (BSL-1.0), zlib 1.3.1 (zlib).

## Limits

- Maximum input size: 128 MiB
- Maximum pages: 512
- Maximum single-page SVG: 16 MiB; total SVG output: 64 MiB
- Maximum WASM linear memory: 512 MiB; worker timeout: 30 seconds
- Some Publisher-specific fonts, WordArt, embedded OLE objects, or proprietary layout effects may differ from Microsoft Publisher. Read-only preview; no editing or macro execution.

## Verification

```bash
pnpm prepare:mspub
pnpm test viewer/plugins/publisher
node tools/libmspub-build/smoke.mjs third_party/libmspub/0.1.6-anyfile.1 viewer/plugins/publisher/examples
```

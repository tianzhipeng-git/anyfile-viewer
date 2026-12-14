# libmspub WASM Build Recipe

Reproducible Docker/Emscripten build for `@anyfile/publisher-viewer`.

## Why source-built

There is no maintained, CSP-safe npm WASM package for Microsoft Publisher (`.pub`) parsing. This recipe compiles unmodified upstream `libmspub` 0.1.6 and `librevenge` 0.0.5 (both MPL-2.0) to WebAssembly with a narrow C++ Embind adapter that outputs bounded SVG pages and document metadata.

## Rebuild

```bash
bash tools/libmspub-build/build.sh third_party/libmspub/0.1.6-anyfile.1
node tools/libmspub-build/smoke.mjs third_party/libmspub/0.1.6-anyfile.1 viewer/plugins/publisher/examples
```

## Runtime limits

- Maximum WASM linear memory: 512 MiB (`-sMAXIMUM_MEMORY=536870912`)
- Maximum pages per document: 512
- Maximum single page SVG: 16 MiB
- Maximum total SVG output: 64 MiB
- Filesystem & networking disabled (`-sFILESYSTEM=0`)

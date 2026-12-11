# libcdr WASM Build Recipe

Reproducible Docker/Emscripten build for `@anyfile/coreldraw-viewer`.

## Why source-built

There is no maintained, CSP-safe npm WASM package for CorelDRAW (`.cdr` / `.cmx`) parsing. This recipe compiles unmodified upstream `libcdr` 0.1.11, `librevenge` 0.0.5 (both MPL-2.0), and `lcms2` 2.20 (MIT) to WebAssembly with a narrow C++ Embind adapter that outputs bounded SVG pages and document metadata.

## Rebuild

```bash
bash tools/libcdr-build/build.sh third_party/libcdr/0.1.11-anyfile.1
node tools/libcdr-build/smoke.mjs third_party/libcdr/0.1.11-anyfile.1 viewer/plugins/coreldraw/examples
```

## Runtime limits

- Maximum WASM linear memory: 512 MiB (`-sMAXIMUM_MEMORY=536870912`)
- Maximum pages per document: 512
- Maximum single page SVG: 16 MiB
- Maximum total SVG output: 64 MiB
- Filesystem & networking disabled (`-sFILESYSTEM=0`)

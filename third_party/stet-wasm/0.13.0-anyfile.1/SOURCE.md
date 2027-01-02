# stet source

This runtime is built from stet v0.13.0 at commit `59f46bb852e2dd2a53ce421a2fcdafe2142e5813`.

- Source archive: https://github.com/AndyCappDev/stet/archive/refs/tags/v0.13.0.tar.gz
- SHA-256: `2a2208e33250efc4c598b14860aea66fe1d180bf83d2a44511cb52212d74d1e9`
- Build recipe: `tools/stet-wasm-build/build.sh`
- Build: default `stet-wasm` features, which include PS/EPS rendering and exclude the optional PDF reader API.

The runtime is distributed under Apache-2.0 OR MIT. Its embedded CMYK profile is CC0 (`LICENSE-CMYK-PROFILE`) and its 35 URW base fonts are under SIL OFL 1.1 (`LICENSE-URW-FONTS`). The unmodified upstream source and project-maintained build recipe are sufficient to reproduce the JavaScript glue and WebAssembly binary.

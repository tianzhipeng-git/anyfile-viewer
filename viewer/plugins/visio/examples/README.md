# Visio fixtures

Unmodified files from libvisio 0.1.11, `src/test/data/`, under MPL-2.0.
Source archive URL and SHA-256: `tools/libvisio-build/upstream.json`.
Original notice: `LICENSE`; full corresponding source is distributed in
`third_party/libvisio/0.1.11-anyfile.2/sources/libvisio.tar.xz`.

- `color-boxes.vsdx`: VSDX shapes, colors and geometry.
- `Visio11FormatLine.vsd`: binary VSD, text, connectors and arrow styles.
- `tdf154379-DrawingUnits-type.vsd`: two-page binary VSD and drawing units.
- `theme-scheme-selection.vsdx`: derived from upstream
  `tdf154379-QuickStyleFillMatrix.vsdx` (MPL-2.0); adds a second, decoy theme
  part after the applied theme so themed fills verify applied theme selection.

Open locally in `/en/view` and `/zh-CN/view`. Verify colors, text and arrows,
page selection, zoom/fit/rotation, narrow viewport, sidebar resize and file
switching. Browser network requests must contain only fixed runtime assets,
not file data or document-linked resources.

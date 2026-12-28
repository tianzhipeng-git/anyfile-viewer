# @anyfile/opendocument-viewer

Read-only browser viewer and Node `./extract` extractor for OpenDocument Text (`.odt`) and OpenDocument Presentation (`.odp`) packages.

## Capabilities

- **Probe (`./probe`)**: Bounded ZIP header and central directory inspection (`<= 1 MiB`) verifying ODT/ODP `mimetype` or `content.xml` while rejecting `.ods`, generic ZIP archives, and non-ZIP files.
- **Web Viewer (`.`)**:
  - `.odt`: Structured document view with metadata bar, outline jump navigation, headings, inline text styles (bold, italic, underline, strikethrough, monospace, super/subscript), safe hyperlinks, nested ordered/unordered lists, tables (`colspan`/`rowspan`), embedded raster images (`Pictures/*`), footnotes, endnotes, comments, and master headers/footers.
  - `.odp`: Slide-by-slide cards with slide titles, hidden-slide indicators, lists, tables, embedded raster images, speaker notes, slide comments, and saved thumbnails.
  - `captureImage()` renders a target to PNG: `.odp` slides by `slide:<n>` (also `page:<n>` or a bare number, default the first slide); `.odt` by `section:<n>` (heading-delimited, same numbering as `./extract`) or the whole `document` (default).
- **Agent Extractor (`./extract`)**:
  - `inspect()` / `read()` for `.odt` (`document`, `outline`, `section:<n>`, `table:<n>`, `comments`, `footnotes`, `endnotes`, `headers-footers`) and `.odp` (`slide:<n>` paginated presentation output).
  - `openEntry()` for extracting non-XML package entries (`Pictures/*`, `Thumbnails/*`, embedded objects) for `--entry` chaining.

## Implementation & Dependencies

- Zero external third-party runtime dependencies beyond existing workspace packages (`@anyfile/viewer-zip/catalog`, `@anyfile/viewer-zip/zip-source`, `@anyfile/viewer-zip/entry-path`, `@anyfile/runtime-assets/xml`, `@anyfile/viewer-protocol`, `@anyfile/viewer-rendering/capture`, `@anyfile/viewer-ui`).
- Safety bounds: 128 MiB max package size, 16 MiB max XML part size, 32 MiB total Web raster image budget, bounded table repeat expansion, and encryption detection via `META-INF/manifest.xml` `<manifest:encryption-data>`.

## Limitations

- Structured read-only representation: does not reproduce exact desktop pagination, custom desktop fonts, vector drawings, charts, formulas, macros, or slide animations/transitions.
- Password-protected OpenDocument files are detected and rejected without attempting decryption.
- OpenDocument Spreadsheets (`.ods` / `.fods`) are handled by `@anyfile/excel-viewer`.

## Verification

```bash
pnpm test viewer/plugins/opendocument
```

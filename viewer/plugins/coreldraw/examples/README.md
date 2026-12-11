# CorelDRAW fixtures

- `fdo65220-2.cdr` (11 KiB): Unmodified ZIP-based CorelDRAW X5 `.cdr` test fixture from LibreOffice (`writerperfect/qa/unit/data/draw/libcdr/pass/fdo65220-2.cdr`), licensed under MPL-2.0.
- `fdo65220-2-riff.cdr` (4 KiB): Standalone RIFF (`CDRF`) stream extracted from `fdo65220-2.cdr` (`content/riffData.cdr`), licensed under MPL-2.0, verifying direct RIFF-based CDR probing and parsing.
- `fdo63782-1.cmx` (35 KiB): Unmodified Corel Presentation Exchange `.cmx` test fixture from LibreOffice (`writerperfect/qa/unit/data/draw/libcdr-cmx/pass/fdo63782-1.cmx`), licensed under MPL-2.0.

## Browser verification checklist

Open locally in `/en/view` and `/zh-CN/view`. Verify vector page rendering, thumbnail sidebar, zoom/fit-width/fit-page controls, narrow viewport layout, switching between `.cdr`, `.cmx`, and other files (including a non-CDR ZIP renamed to `.cdr` not routing to `coreldraw`), and that network requests only fetch `/vendor/libcdr/0.1.11-anyfile.1/*` assets.

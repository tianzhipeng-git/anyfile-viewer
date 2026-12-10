# Microsoft Publisher fixtures

- `fdo59355-1.pub` (11 KiB): Unmodified `.pub` test fixture from LibreOffice (`writerperfect/qa/unit/data/draw/libmspub/pass/fdo59355-1.pub`), licensed under MPL-2.0.
- `testPUBLISHER.pub` (64 KiB): Unmodified `.pub` test document from Apache Tika (`tika-parser-microsoft-module/src/test/resources/test-documents/testPUBLISHER.pub`), licensed under Apache-2.0.

## Browser verification checklist

Open locally in `/en/view` and `/zh-CN/view`. Verify page rendering, thumbnail sidebar, zoom/fit-width/fit-page controls, narrow viewport layout, switching between `.pub` and other files (including a plain-text SSH `.pub` key routing to `ace-code-text`), and that network requests only fetch `/vendor/libmspub/0.1.6-anyfile.1/*` assets.

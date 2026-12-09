# Large Log & Structured Text Viewer (`@anyfile/large-log-viewer`)

Plugin ID: `large-log-stream`

## Capabilities

- **Instant open for multi-GB local files**: reads 256 KiB sliding byte windows on demand via `File.slice()` without loading the whole file into memory.
- **Automatic large-file routing**:
  - Dedicated log extensions (`.log`, `.syslog`, `.err`, `.trace`, `.ldjson`) probe at support level `4` for any size.
  - Shared structured/text extensions (`.jsonl`, `.ndjson`, `.csv`, `.tsv`, `.txt`) probe at level `2` below 16 MiB (leaving Excel / DuckDB / Code viewers as default while keeping this viewer available in the switcher) and automatically promote to level `4` at `>= 16 MiB` so multi-hundred-MB and multi-GB files route straight to the streaming viewer instead of hitting memory limits.
- **Virtualized viewport**: renders only visible rows with semantic log-level highlighting (`FATAL`, `ERROR`, `WARN`, `INFO`, `DEBUG`, `TRACE`), character encoding switching, and instant jump to top/end.
- **Worker-backed streaming search & filtering**: scans files in 512 KiB chunks inside a Web Worker (with async chunked fallback when Workers are unavailable), supporting substring and regular expression matching, case sensitivity, multi-level filtering, live match highlighting, incremental progress, cancellation, and jumping back to original file context.
- **Structured line inspector**: clicking any row opens a detail drawer showing formatted JSON + key-value fields for JSONL, header-mapped columns for CSV/TSV, or full untruncated line text (up to 64 KiB) for logs.
- **Agent `./extract`**: Node-side range-read and streaming extractor providing `inspect` (mode, estimated line count, CSV columns / JSONL sample keys, level summary) and `read` across `lines`, `head`, and `tail` targets with substring or `/regex/flags` filtering.

## Limitations

- Single lines longer than 4 KiB are truncated in the virtualized row strip (clicking the row inspects up to 64 KiB).
- Streaming filter results are capped at 200,000 matching line entries per query to keep memory bounded.
- Non-UTF-8 encodings are decoded per row; byte-level search matches after decoding with the selected encoding.

## Verification

```bash
pnpm test viewer/plugins/large-log
```

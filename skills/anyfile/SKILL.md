---
name: anyfile
description: Read local files that plain text tools cannot — binary, proprietary, archive, and database formats such as PDF, Office/iWork/Visio/Project, SQLite/DuckDB, Outlook PST, Apple plist, HDF5/NetCDF, SPSS/Stata/SAS, EPUB/DjVu/CHM, ZIP/7z/RAR, PSD/EXR/HEIC/JXL/camera RAW/DICOM, CAD and BIM (DWG/DXF/IFC/STEP), 3D models, fonts, ML weights, WASM/ELF/PE binaries, and extensionless blobs. Use when the user asks what is inside such a file, or when Read/cat returns binary garbage. Runs the `anyfile` CLI locally and read-only to inspect the format, extract structured text, run read-only SQL, or render a bounded PNG preview.
license: Apache-2.0
compatibility: Requires Node.js 24+ (the CLI runs via npx). Rendering documents, CAD, and 3D needs a local Chrome, Edge, Brave, or Chromium.
---

# anyfile

`anyfile` identifies and reads a wide range of file formats entirely on this machine. Nothing is uploaded, and it never modifies files.

Do not use it for plain text, source code, or images your own file-reading tool can already view (PNG, JPEG, GIF, WebP). Read those directly.

## Setup

Run `anyfile --version`. If the command is not found, use `npx -y anyfile-cli` instead of `anyfile` in every command below (Node.js 24+ required). The user can install it permanently with `npm i -g anyfile-cli`.

## Workflow

### 1. Inspect first

```bash
anyfile inspect ./data.sqlite
```

This prints JSON: the detected format, `capabilities`, `renderEngines`, format `metadata`, and readable `targets`. Pass several paths (`anyfile inspect a b c`) to batch-probe them in one call; the output is then an array of `{ path, result }` (or `{ path, error }`) objects.

```json
{
  "pluginId": "sqlite-database",
  "formatName": "SQLite viewer",
  "matchedBy": "extension",
  "capabilities": ["read", "query"],
  "renderEngines": ["chromium"],
  "metadata": { "sizeBytes": 12288, "tableCount": 2, "tables": [{ "name": "users", "rows": 5, "columns": ["id:INTEGER", "name:TEXT"] }] },
  "targets": [
    { "id": "schema", "title": "Database Schema", "kind": "entry" },
    { "id": "table:users", "title": "users", "kind": "table", "size": 5 }
  ]
}
```

`renderEngines` lists how the file can be rendered to PNG: `chromium` is present whenever the file routes to a plugin (so nearly always), and `node-pixel` is added when the format renders natively without a browser. Use it to know that `render` works even when `capabilities` omits `render`.

`metadata` often answers the question on its own (page count, table schemas, author, dimensions). Stop there if it does.

### 2. Choose the next command from `capabilities`

| Goal | Command | When |
|---|---|---|
| Text, tables, or JSON | `anyfile read <path> [--target <id>]` | `capabilities` contains `read` |
| Search across all targets | `anyfile search <path> --query "<kw>"` | `capabilities` contains `read` |
| Filter or aggregate data | `anyfile query <path> --sql "<SELECT ...>"` | `capabilities` contains `query` |
| See what it looks like | `anyfile render <path> [--target <id>] --out preview.png` | `renderEngines` is non-empty (almost always) |

### 3. Read

```bash
anyfile read ./mail.pst --target folder:8042
anyfile read ./mail.pst --target folder:8042 --filter invoice
```

- Copy target ids exactly from `targets`. They are opaque; never build them yourself.
- Without `--target`, the first or default target is read.
- Output is capped at 48 KiB by default (`--max-bytes`, up to 262144). When more remains, `nextCursor: <cursor>` is printed on stderr. Continue with `--cursor <cursor>`, using the same `--target`.
- For large output, add `--out chunk.md`. Content goes to the file, and stdout prints a JSON summary that includes `nextCursor`.
- Add `--json` to `read`/`query` to get one JSON object (`content`, `pluginId`, `contentType`, `truncated`, `nextCursor`) on stdout, so nothing is split across stderr.

### 3.5. Search across targets

```bash
anyfile search ./report.pdf --query "invoice"
anyfile search ./workbook.xlsx --query "revenue" --json
anyfile search ./mail.pst --query "urgent" --max-per-target 5 --max-matches 30
```

- Scans all readable targets (PDF pages/forms/annotations, Excel sheets, PST folders, database tables, etc.) in a single call and returns matching target ids with bounded snippets, so you can jump straight to relevant targets with `read` or `render`.
- Pass `--target <id>` (repeatable) to restrict the search to specific targets, `--case-sensitive` for exact case, `--max-per-target` (default 10, max 100), `--max-matches` (default 50, max 500), `--max-bytes`, `--json`, or `--out <file>`.

To list which plugins and extensions are supported before opening a file, run `anyfile formats --json`; run `anyfile doctor` when a command fails to see Node, browser, and vendor-cache status.

### 4. Query (databases, spreadsheets, and statistical datasets)

```bash
anyfile query ./data.sqlite --sql "SELECT role, count(*) FROM users GROUP BY role"
anyfile query ./sales.xlsx --sql 'SELECT "Region", SUM("Amount") AS total FROM "Sales" WHERE "Amount" > 100 GROUP BY "Region"'
anyfile query ./orders.csv --sql 'SELECT "name", "amount" FROM "Sheet1" ORDER BY "amount" DESC LIMIT 20'
anyfile query ./survey.sav --sql 'SELECT "Species", COUNT(*) AS n, ROUND(AVG("Sepal.Length"), 2) FROM data GROUP BY "Species"'
```

Only read-only SQL is allowed (`SELECT`, `WITH`, `EXPLAIN`, read-only `PRAGMA`). Take table/sheet and column names from `metadata` (`tables` or `sheets`) or the `schema` target, pass `--target sheet:<name>` (or `--target data|variables|value-labels` for statistical files) to scope a query, and add `LIMIT` to wide scans.

### 5. Render

```bash
anyfile render ./drawing.dwg --out /tmp/drawing.png
anyfile render ./report.pdf --target page:3 --max-dim 1200 --out /tmp/page3.png
anyfile render ./report.pdf --target page:1-3 --out-dir /tmp/pages
anyfile render ./part.step --target top --target front --target iso --out-dir /tmp/views
```

- Always pass `--out` (single target) or `--out-dir` (one or more `--target` values); without `--out`, raw PNG bytes go to stdout. Open the PNG(s) with your image-viewing tool afterwards.
- Repeat `--target` with `--out-dir <dir>` to batch-render multiple pages or views in a single browser launch and document load (up to 50 targets per call). A contiguous run can be written as `<prefix>:<start>-<end>` (e.g. `--target page:1-5`). Files are written as `01-<target>.png`, `02-<target>.png`, etc., and stdout prints a JSON summary (`pluginId`, `engine`, `outDir`, `results`) with per-target dimensions or inline `error`.
- The longest side defaults to 1600 px (`--max-dim`, up to 4096).
- Raster formats (PSD, EXR, HDR, HEIC, JXL, DICOM, camera RAW) render without a browser. Documents, CAD, Office, and 3D render through a local Chromium-based browser even when `capabilities` does not list `render`.
- 3D models accept `--target top|front|right|iso`.

### 6. Nested files inside archives, attachments, and Office documents

Pass `--entry <id>` to `inspect`, `read`, `search`, `query`, or `render` to read embedded files directly without extracting to disk. Repeat `--entry` for multi-level containers (up to 4 levels deep). `inspect` lists every openable entry as a target with `kind: "entry"`.

```bash
anyfile inspect ./bundle.zip --entry docs/report.pdf
anyfile read ./bundle.zip --entry docs/report.pdf --target page:1
anyfile query ./bundle.zip --entry data.sqlite --sql "SELECT count(*) FROM items"
anyfile read ./outer.zip --entry inner.zip --entry notes.docx
anyfile inspect ./mail.pst --entry attachment:200024:6710
anyfile read ./deck.pptx --entry entry:ppt/embeddings/Microsoft_Excel_Sheet1.xlsx --target sheet:Sheet1
```

## Errors

Failures print one JSON object on stderr, `{"code": "...", "message": "..."}`, and the command exits with status 1.

| `code` | What to do |
|---|---|
| `invalid-argument` | Fix the command (missing path or `--sql`, bad flag value, SQL syntax). |
| `access-denied` | The path does not exist or cannot be read. Check it. |
| `target-not-found` | Re-run `inspect` and copy an `id` from `targets`. |
| `unsupported-capability` | The format cannot do that operation. Try another one from `capabilities`, or `render`. |
| `invalid-file` / `encrypted-file` | The file is corrupt, unrecognized, or password-protected. Tell the user. |
| `runtime-unavailable` | No local browser or WebGL, or a decoder download failed. Set `ANYFILE_BROWSER_PATH` to a local Chromium-based browser, check network access, or report the error to the user if the environment blocks launching the browser. |
| `timeout` / `resource-limit` | Narrow the scope: pick a smaller target, lower `--max-bytes` or `--max-dim`, or add `LIMIT`. |

## Offline use

Some formats download a WASM decoder on first use into `~/.cache/anyfile` (SHA-256 verified; file contents are never sent). For machines without network access, pre-fetch them with `anyfile cache add all`.

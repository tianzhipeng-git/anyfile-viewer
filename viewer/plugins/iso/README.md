# ISO 9660 disc image viewer

Browses the file system inside an ISO 9660 (ECMA-119) disc image without mounting it or
uploading it. Reads the volume descriptors and directory records sector by sector through
`File.slice()` (Web) or `BinarySource` (Agent), so large images open without a full read.

## Capabilities

- Volume label, system/application identifiers, logical block size, block count and
  capacity, plus creation/modification dates.
- A filterable directory and file tree with sizes and per-entry modification dates.
- Prefers Joliet (supplementary volume descriptor) names when present, so file and folder
  names keep their original case; falls back to the primary descriptor otherwise.
- Agent `./extract`: `inspect` reports volume metadata and file/directory counts; `read`
  returns a paginated, filterable Markdown directory listing; `openEntry` reads one file's
  bytes by `entry:<path>` (or a bare `<path>`, within `maxBytes`).

## Limits

- ISO 9660 only. UDF, multi-session, and encrypted images are not expanded.
- The listing and metadata cover the whole image; file contents are only read on demand via
  `openEntry`, not extracted or rendered up front.
- Directories are walked within a 64 MiB / 100,000-entry budget over a maximum depth of 64.

## Implementation

- `src/iso9660.ts`: pure sector reader — volume descriptor set and recursive directory walk.
- `src/load.ts`: adapters mapping `Blob` and `BinarySource` to the sector reader.
- `src/probe.ts`: reads only the header through the primary volume descriptor.
- `src/index.ts` / `src/ui.ts`: viewer entry and the inspector UI.
- `src/extract.ts`: Agent structured extractor.

## Verify

```bash
pnpm test viewer/plugins/iso
```

# BI Report Viewer (`@anyfile/bi-report-viewer`)

Local read-only inspector and Agent `./extract` support for Power BI (`.pbix`, `.pbit`) and Tableau (`.twb`, `.twbx`) business intelligence reports.

## Capabilities

- **Power BI (`.pbix`, `.pbit`)**:
  - Reads ZIP package metadata (`Version`, `Metadata`, `Connections`, `DataModelSchema`, `Report/Layout`, `DataMashup`).
  - Displays tables, columns, data types, DAX measures, calculated columns, calculated tables, Power Query M expressions (including `Formulas/Section1.m` inside `DataMashup`), relationships, Row-Level Security (RLS) roles, report pages, visuals, bound fields, and filters.
  - Notes binary VertiPaq `DataModel` payloads in `.pbix` files while still inspecting layout, visuals, connections, and Power Query scripts.
- **Tableau (`.twb`, `.twbx`)**:
  - Reads XML workbooks and packaged `.twbx` ZIP archives.
  - Displays data sources, connection details, custom SQL, tables, physical columns, calculated fields, parameters, joins, worksheets (shelves, mark types, filters), dashboards (dimensions and zones), and package entries.
- **Agent `./extract`**:
  - Supports session caching (`openSession`), `inspect`, paginated/filtered `read` (`overview`, `datasources`, `tables`, `table:<n>`, `calculations`, `relationships`, `pages`, `page:<n>`, `roles`, `entries`), and `openEntry` for embedded files inside `.pbix`/`.pbit`/`.twbx` archives.

## Implementation & Dependencies

- Pure TypeScript with zero runtime WASM/Worker assets.
- Uses `@anyfile/viewer-zip` for bounded EOCD probing and zip-bomb-protected decompression, `@anyfile/runtime-assets/xml` for cross-environment XML parsing, and `@anyfile/viewer-ui` (`createInspectorViewer`).

## Limits & Known Limitations

- Structural and metadata inspection only; does not render live Power BI or Tableau charts/dashboards or execute DAX/Power Query/Tableau formulas.
- Binary VertiPaq `DataModel` (`.pbix`) and embedded `.hyper`/`.tde` extracts (`.twbx`) are summarized by entry size rather than queried as live databases.
- Safety limits: 2 GiB ZIP container, 64 MiB standalone `.twb`, 32 MiB single metadata entry, 64 MiB total metadata decompressed, 10,000 ZIP entries, 16 MiB `openEntry` read.

## Verification

```bash
pnpm test viewer/plugins/bi-report
```

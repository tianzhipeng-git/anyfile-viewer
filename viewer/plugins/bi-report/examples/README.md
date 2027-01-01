# BI Report Examples

All fixtures in this directory are original, minimal, redistributable sample files (CC0 / MIT) matching the Power BI Desktop OPC/ZIP and Tableau Desktop XML/ZIP schemas:

- `sales-template.pbit` — Power BI Desktop template (`.pbit`) containing UTF-16LE `Version`, `Metadata`, `DataModelSchema` (tables, columns, DAX measures, calculated column, relationship, RLS role), `Report/Layout` (2 pages with visuals and filters), and `DataMashup` (embedded Power Query `Formulas/Section1.m`).
- `executive-report.pbix` — Power BI Desktop report (`.pbix`) containing UTF-16LE `Version`, `Connections`, `Report/Layout`, `DataMashup`, and a binary `DataModel` entry to verify `.pbix` inspection without a JSON `DataModelSchema`.
- `superstore-sample.twb` — Tableau Workbook XML (`.twb`) with parameters, PostgreSQL join and custom SQL data source, calculated fields, worksheets, and an executive dashboard.
- `regional-dashboard.twbx` — Tableau Packaged Workbook (`.twbx`) bundling a `.twb` workbook and `Data/sales.csv` for packaged inspection and `openEntry` verification.

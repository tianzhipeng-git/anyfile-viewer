import { defineFormat } from "./define-format";

export const duckdbFormat = defineFormat(
  "duckdb",
  "code-data",
  3,
  { name: "DuckDB database", title: "Open DuckDB Databases Online", description: "Browse DuckDB tables, columns, records and run read-only SQL queries without installing database software.", introduction: "A DuckDB database keeps analytical tables, indexes and metadata in one file. Anyfile attaches the selected database to DuckDB-Wasm and exposes schema-driven, paged inspection plus a read-only SQL query console without sending it to a server.", canShow: ["Schemas, tables, columns, paged rows and a collapsible read-only SQL query console","Values decoded by the compatible DuckDB-Wasm engine"], limitations: ["Files from incompatible storage versions may not open","Only read-only SQL queries are allowed; writes and remote extension downloads are blocked"], faq: [{ question: "Can viewing a DuckDB file modify it?", answer: "No. Anyfile uses a read-only inspection path and never saves database changes to the selected file." }] },
  { name: "DuckDB 数据库", title: "在线打开 DuckDB 数据库", description: "无需安装数据库软件，即可浏览 DuckDB 数据表、列、记录并运行只读 SQL 查询。", introduction: "DuckDB 数据库在单个文件中保存分析型表、索引和元数据。Anyfile 把所选数据库挂载到 DuckDB-Wasm，提供 schema 驱动的分页检查与只读 SQL 查询控制台，不发送到服务器。", canShow: ["schema、数据表、列、分页记录与可折叠只读 SQL 查询控制台","由兼容 DuckDB-Wasm 引擎解码的值"], limitations: ["不兼容存储版本的文件可能无法打开","仅允许只读 SQL 查询，禁止写入修改与自动下载远程扩展"], faq: [{ question: "查看 DuckDB 文件会修改它吗？", answer: "不会。Anyfile 使用只读检查路径，绝不会把数据库修改保存到所选文件。" }] },
  {},
  undefined,
  ["ddb"],
);


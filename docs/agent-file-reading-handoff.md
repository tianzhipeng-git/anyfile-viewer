# Agent 文件读取：M4 交接

过渡文档，配合 `docs/agent-file-reading-plan.md` 使用；M5 文档合流时与计划文档一起删除。

## 当前状态

M4 全部主体能力与打包修复已合入 `dev`，门禁 `pnpm check`、`pnpm build`、离线 `dist/cli.mjs` 冒烟测试均已覆盖。

### 已完成

- **`./extract`（39 个插件）**
  - 桶 1 全部：`duckdb`（含只读 SQL `query`、magic-byte 分发、本地/vendor 扩展加载）、`torrent`、`scientific-data`（已登记 `src/hdf5-node.ts`）、`ml-weights`、`mpp`、`visio`、`iwork`、`ofd`、`xps`、`archive`、`calendar-contacts`、`certificate`、`har`
  - 桶 2：`epub`、`fictionbook`、`chm`、`comic-book`、`mind-map`、`svg`、`design-source`
  - 桶 3：`dicom`、`general-raster`、`modern-raster`（JXL 经 `/vendor/jxl-oxide-wasm/0.12.6/` 加载，1-based 帧目标）、`camera-raw`
  - 桶 4：`pdf`（纯 JS `DOMMatrix` polyfill）、`djvu`、`ifc`（纯 JS STEP 元数据提取）
  - 桶 5 全部：`excel`、`font`、`dev-array`、`dev-native-binary`、`dev-source-map`、`dev-wasm`（含真实 `examples/sample.wasm` 样例，`code`/`hex` 已决定不做）
  - 以及 M2/M3 的样板插件
- **`captureImage`（14 个插件）**
  - `@anyfile/rendering-3d` 的 `captureSceneImage`（`src/capture.ts`）离屏正交渲染，支持 `top`/`front`/`right`/`iso` 视角；`mesh-3d`、`print-3d`、`point-cloud`、`ifc`、`cad-exchange`、`cad-dwg` 透传 `create3dViewer` 返回的 `captureImage`。
  - `pdf`、`djvu`、`ofd`、`cad-2d`、`postscript`、`word`、`powerpoint`、`legacy-office` 各自实现按页/幻灯片截图，并接入 `reportPreview`。
- **共享能力与协议**
  - `@anyfile/viewer-protocol`：`readPagedTextDocument`、`parsePageTarget`、`markdownDocumentHeader`、`downscaleRgba`（分页上限强制收敛到 `HARD_READ_MAX_BYTES`）。
  - `@anyfile/rendering-publication/text`：电子书 XHTML → Markdown（含单测）。
  - `@anyfile/raw-decoder`：`loadLibRawFromVendor`（Node 侧 LibRaw，含单测）。
- **Agent 运行时与打包**
  - `viewer/agent/dist/cli.mjs`：注入 `__filename`/`__dirname`，内置 `happy-dom` 依赖，`defaultVendorRoots()` 兼容 `dist/chunks/` 四层深度，CDP/Chromium 生命周期与并发初始化已加固。
  - `viewer/agent/src/dist-smoke.test.ts`：离线（`ANYFILE_VENDOR_UPSTREAM_URL=""`）覆盖 `epub`、`stat-data`、`general-raster`、`plist`、`sqlite`、`pst`、`duckdb`、`modern-raster`（`.jxl`/`.heic`）、`pdf`、`ifc`、`excel`、`dev-wasm`。
  - `ANYFILE_BROWSER_ARGS`：给渲染用 Chromium 追加启动参数（例如 Ubuntu AppArmor 限制 userns 时设为 `--no-sandbox`）。
  - `pnpm generate:agent`：生成提取器、渲染器加载器和 vendor 插件映射；产物已 gitignore，`typecheck`/`test`/`build` 会先跑它。

### 仍受样例或格式限制未做

- `pixelmator-pxd`：没有可公开分发的 `.pxd` 样例。
- `mobi` 的 `./extract`：缺少真实 `.mobi`/`.azw3` 样例。
- `cad-dwg` 的元数据 `./extract`：缺少真实 `.dwg` 样例（已提供 3D `captureImage`）。

## 待人工/R2 处理项

1. **上传缺失的 R2 vendor 资产**（供 Agent 远程按需下载与 Web 离线加速）：
   - `vendor/jxl-oxide-wasm/0.12.6/jxl_oxide_wasm_bg.wasm`（已由 `pnpm prepare:jxl` 从 `node_modules` 拷贝至 `public/vendor/jxl-oxide-wasm/0.12.6/jxl_oxide_wasm_bg.wasm`，约 1.62 MiB）。
   - DuckDB 扩展（`@duckdb/duckdb-wasm@1.32.0` 内嵌 DuckDB `v1.4.3`，commit `d1dc88f950`；代码已支持从 `/vendor/duckdb/1.32.0/extensions/` 加载并在缺失时回退）：
     - `vendor/duckdb/1.32.0/extensions/v1.4.3/wasm_eh/parquet.duckdb_extension.wasm`
     - `vendor/duckdb/1.32.0/extensions/v1.4.3/wasm_eh/json.duckdb_extension.wasm`
     - `vendor/duckdb/1.32.0/extensions/v1.4.3/wasm_mvp/parquet.duckdb_extension.wasm`
     - `vendor/duckdb/1.32.0/extensions/v1.4.3/wasm_mvp/json.duckdb_extension.wasm`
2. **`epub`、`fictionbook` 样例**仍为项目自生成的 CC0 文件，后续可按需替换为 Project Gutenberg 等公有领域真实书籍以覆盖更丰富的元数据。

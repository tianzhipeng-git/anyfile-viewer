# FITS 天文数据查看器 (`fits`)

## 基本介绍

- **插件 ID**：`fits`
- **格式入口**：`.fits`、`.fts`

在浏览器中只读查看 FITS（Flexible Image Transport System）天文数据：头数据单元（HDU）链、每张头信息卡片（关键字、值、注释）、灰度图像预览与数值统计、WCS 天球坐标字段，以及二进制 / ASCII 数据表的分页行。文件不上传，不执行其中任何内容。

## 实现原理

1. `src/probe.ts` 只读首个 2880 字节块：校验首张卡片是 `SIMPLE  = T` 且头部在读窗内有 `END` 卡片（头部跨多个块时再读最多 64 KiB），命中返回等级 3；截断与伪装文件返回 0。
2. `src/fits.ts` 按字节范围顺序遍历 HDU 链：读 2880 字节头块直到 `END`，解析 `BITPIX` / `NAXIS` / `NAXISn` / `PCOUNT`，按 HDU 类型计算数据大小并补齐到 2880 字节，再定位下一个 HDU。头块超过 4 MiB、HDU 超过 64 个或表格超过上限会抛 `resource-limit`。
3. `src/cards.ts` 解析 80 字符卡片：`= value` 部分（字符串 `''` 转义、逻辑值、数值、复数）、`/ comment`，以及 COMMENT / HISTORY 等无值卡片。
4. `src/image.ts` 解码 8/16/32/64 位整型与 32/64 位浮点（大端）像素，应用 `BSCALE`/`BZERO`，做线性 min–max 拉伸得到 RGBA8 预览并统计 min/max/mean；`BITPIX` 决定每个像素的字节宽度，单图最多 16 Mi 像素（超出只显示前若干行）。Web 端在 `src/image-worker.ts` 的一次性 Worker 中解码（`runWorkerTask`）。
5. `src/table.ts` 解析 `TFORMn`（`rA` 字符、`L`/`B`/`I`/`J`/`K` 整数、`E`/`D` 浮点、`C`/`M` 复数、`X` 位数组；`P`/`Q` 变长列显示占位符），按行读取 BINTABLE 行。
6. `src/ui.ts` 用共享 Inspector UI Kit 渲染概览（HDU 列表）、头信息卡片表、图像画布（`@anyfile/viewer-rendering` 的 `InteractiveViewport`，可缩放/拖动/旋转）与数据表分页；工具栏提供 HDU 选择器与即时筛选。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/viewer-protocol` | 插件协议、错误类型、`readBlob` 与本地化辅助 |
| `@anyfile/viewer-ui` | 共享 Inspector UI Kit 原语与宿主主题变量 |
| `@anyfile/viewer-rendering` | 共享 `InteractiveViewport` / `CanvasSurface` 画布视口与灰度拉伸（`./colormap`） |
| `@anyfile/runtime-assets` | `runWorkerTask` 一次性图像解码 Worker |

没有第三方解析器、WASM 或网络请求，仅使用 `DataView` / `TextDecoder` / Blob 分片。

## 已知限制

- 只读检查：不编辑、不上传。
- 不支持压缩图像 HDU（fpack 的 `.fz` 格式）、分块图像（tile）以及首个图像平面以外的轴（多出的轴仅在统计中标注）。
- 表格的变长列（`P`/`Q`）、位数组以外的高级类型只显示占位符。
- 输入上限 256 MiB，单图解码上限 16 Mi 像素，单个头不超过 4 MiB，最多 64 个 HDU。
- `renderImage` 只输出图像 HDU 的灰度拉伸结果（默认第一个图像 HDU，或 `image:<n>` target）。

## Agent extract

[src/extract.ts](src/extract.ts)（`./extract`）复用同一份 `parseFitsStructure()` / `decodeFitsImage()` / `readTableRows()`，经 `context.file` 分片读取。

- `inspect`：格式、文件大小、HDU 数、主 HDU 的 BITPIX 与维度、图像/表格 HDU 数量与提示；`targets` 为 `overview` 以及每个 HDU 的 `header:<n>`、`image:<n>`、`table:<n>`。
- `read`（`line:` / `row:` 游标分页，均支持 `filter`）：`overview`（默认）、`header:<n>`（头信息卡片表）、`image:<n>`（维度、数值统计与 WCS）、`table:<n>`（列名 + 行，按 `row:` 游标分页）。
- `renderImage`：把图像 HDU 解码为 RGBA 并通过 `downscaleRgba` 限幅；`target` 为 `image:<n>` 或省略（取第一个图像 HDU）。
- 不支持：`query`、`openEntry`。

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)。
- [样例目录](examples/)：`orion-nebula.fits`（64×48 float32 星云图像 + WCS 元数据）、`star-catalog.fits`（20 行 6 列的 BINTABLE 星表），另有截断与伪装负样例。

```bash
pnpm test viewer/plugins/fits
```

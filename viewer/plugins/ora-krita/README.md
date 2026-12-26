# OpenRaster 与 Krita 查看器 (`ora-krita`)

在浏览器本地只读查看 OpenRaster（`.ora`）与 Krita（`.kra`）分层图像：显示保存的合成图，并列出图层结构。

## 基本介绍

- **插件 ID**：`ora-krita`
- **格式入口**：`.ora`、`.kra`
- **能力**：显示文件内保存的合成图（`mergedimage.png`，回退到 `Thumbnails/thumbnail.png` / `preview.png`）；缩放、旋转、适应窗口；右侧列出图层树（名称、层级、可见性、不透明度与混合模式）。
- **Agent 提取 (`./extract`)**：支持 `inspect`（画布尺寸、格式、图层计数、合成图条目）、`read`（`summary` / `layers` / `composite` 的 Markdown 摘要与分层列表，支持关键词过滤与游标分页）以及 Node 侧 `renderImage`（通过 `@anyfile/viewer-rendering/node-image` 免浏览器解码合成 PNG 并按 `maxDimension` 缩放）。
- **数据处理**：文件在浏览器本地只读处理，不上传。

## 实现原理

1. [src/probe.ts](src/probe.ts) 只读取 ZIP 中央目录（有界分片），按条目名识别布局：`.ora` 需 `stack.xml`，`.kra` 需 `maindoc.xml`，并至少含一张合成图或缩略图。
2. [src/package.ts](src/package.ts) 用 `@zip.js/zip.js` 建立只读 ZIP 视图，按需解压单个条目，施加解压大小与条目数上限。
3. [src/model.ts](src/model.ts) 用共享 XML 接口解析 `stack.xml`（OpenRaster）或 `maindoc.xml`（Krita），归一化为统一图层树；支持嵌套图层组。
4. [src/index.ts](src/index.ts) 读取合成图并解码为 `ImageBitmap`，交给 [src/viewport.ts](src/viewport.ts) 的 Canvas 视口渲染；[src/ui.ts](src/ui.ts) 构建工具栏与图层树面板。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/archive-metadata-viewer` | 有界 ZIP 中央目录探测（`readBookZipCatalog`） |
| `@anyfile/runtime-assets` | 共享 XML 解析接口 |
| `@anyfile/viewer-protocol` | 插件协议、错误类型与本地化辅助 |
| `@anyfile/viewer-rendering` | 共享 Canvas 视口、资源管理与 Node 侧 PNG 解码（`./node-image`） |
| `@zip.js/zip.js` | 只读 ZIP 条目读取 |

## 已知限制

- 仅显示文件保存时的合成图，不重新混合或单独渲染单个图层（Krita 图层像素为分块 LZF 编码，本插件不重建）。
- 不提供图层编辑、图层显隐开关或导出。
- 无合成图且无缩略图的文件仍可列出图层结构，但不显示图像。

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)、[图层解析](src/model.ts)。
- [样例目录](examples/)：真实 Krita 模板与 MyPaint 测试 OpenRaster。
- 需人工浏览器验收：打开两个样例、缩放/旋转、窄窗口下的图层面板、移除文件后无残留。

```bash
pnpm test viewer/plugins/ora-krita
```

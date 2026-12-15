# PDF.js 查看器 (`pdfjs-pdf`)

基于 Mozilla PDF.js 的 PDF 文档浏览器内预览插件。

## 基本介绍

- **插件 ID**：`pdfjs-pdf`
- **支持格式**：`.pdf`（`application/pdf`）及兼容 PDF 的 `.ai`（通过 PDF 签名识别）
- **能力**：分页浏览与页码跳转、缩放、适合宽度/适合页面、大纲目录与缩略图侧栏、密码保护 PDF 解锁、可选中复制的文本层
- **示例文件**：见 [examples/](examples/README.md)

## 实现原理

1. **打开流程**（`src/index.ts`）
   - 读取文件头 1 KiB，校验 `%PDF-` 魔数
   - 通过 `URL.createObjectURL` 将文件交给 PDF.js 加载
   - 建立共享分页视口外壳后返回控制器；PDF 加载、密码输入和错误显示在后台继续处理，`onPassword` 不阻塞 `open()`

2. **渲染引擎**（`src/pdf-engine.ts` + `src/pdf-view.ts`）
   - 使用 `pdfjs-dist` 的 `getDocument()`，Worker 指向 `pdf.worker.min.mjs`
   - CMap、ICC、标准字体、WASM 等辅助资源从 `/vendor/pdfjs/{version}/` 静态目录加载（由 `scripts/prepare-pdfjs-assets.mjs` 准备）
   - 将 `PDFDocumentProxy` 适配为 `@anyfile/viewer-rendering/paged` 的 `PagedDocumentSource`：按可见区域按需加载页面与渲染 `<canvas>`，并按每页真实尺寸更新版面；超出 8 页活跃窗口时回收离屏 Canvas 并调用 `page.cleanup()`
   - 实现 `getPageText`：用未缩放视口把 `getTextContent()` 的每个文本 run 换算为页面分数坐标（`scale: 1`），交给共享分页外壳叠加可选中透明文本层（`pdf-text.ts`）；工具栏「文本层」按钮可开关
   - 后台异步解析 PDF 书签大纲（最多 500 项）并支持按需渲染侧栏缩略图
   - 缩放范围 37.5%–300%（基准按 96/72 CSS 比例换算），单 canvas 像素上限 1,600 万像素

3. **UI**
   - 复用 `@anyfile/viewer-rendering/paged` 提供的工具栏、目录/缩略图侧栏、键盘导航与 `ResizeObserver` 适配
   - 仅额外挂载受主题变量控制的密码解锁浮层

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/viewer-protocol` | 插件协议、错误类型与本地化辅助 |
| `@anyfile/viewer-rendering`（`./paged`） | 共享分页文档视口、工具栏、画布回收与侧栏 |
| `pdfjs-dist@6.2.108` | PDF 解析、Worker 与页面渲染 |

运行时还需部署 `public/vendor/pdfjs/` 下的 cmaps、iccs、standard_fonts、wasm 资源。

## 已知限制

- 仅处理 PDF 内容；旧版 PostScript `.ai` 由 postscript 插件处理，不支持 XPS、DjVu
- 不支持表单填写、批注编辑；文本选择复制依赖 PDF.js 文本层（已启用，可在工具栏关闭）
- 复杂字体/色彩管理依赖静态资源是否完整部署；缺失时可能出现乱码或色彩偏差
- 单页 Canvas 按 1600 万像素预算降低实际渲染比例，极大页面的细节清晰度会受限
- 加密 PDF 仅支持打开密码，不支持证书签名验证
- 插件通过 Blob URL 交给 PDF.js 加载，不在主线程主动整文件复制；解析器、字体及页面缓存仍会占用内存，超大 PDF 受浏览器资源约束

## Agent 提取（`./extract`）

[src/extract.ts](src/extract.ts) 在 Node 中使用 `pdfjs-dist` 的 legacy 构建（预加载 `pdf.worker.mjs` 作为同线程 fake worker，不起 Worker 线程），通过 `PDFDataRangeTransport` 按需从 `BinarySource` 区间读取（关闭自动预取），CMap / 标准字体经 `context.vendor` 从 `pdfjs/<version>/` 读取，全程不联网、不解码图片：

- `inspect`：页数、PDF 版本、是否加密、`documentInfo`（Title / Author / Subject / Keywords / Creator / Producer / 日期）、大纲标题（最多 200 条，缩进表示层级）、前 20 页的页面尺寸与含文本页数；另列出 AcroForm 表单字段（名称 / 类型 / 填报值 / 所在页）、批注（页 / 类型 / 作者 / 文本）与内嵌附件（名称 / 描述）。目标为 `page:<n>`，有表单字段时追加 `form`，有批注时追加 `annotations`，每个附件追加 `attachment:<id>`。
- `read`：Markdown；`page:<n>` 为该页 `getTextContent()` 文本，同一基线的文本片段合为一行（自上而下、行内自左向右）；`form` 为表单字段清单，`annotations` 为批注清单；省略 `target` 时为文档信息 + 全部页面，只解析到当前分页窗口所需的页面。无 `filter` 按字节偏移分页（`offset:`），有 `filter` 只返回包含关键字的行（`line:`）。
- `openEntry`：`attachment:<id>` 读取 `.pdf` 内嵌附件（PDF Portfolio / 发票 XML 等）的原始字节，超出 `maxBytes` 报 `resource-limit`。
- 需要打开密码的 PDF 返回 `encrypted-file`；文件上限 2 GiB（`resource-limit`）。
- 浏览器 `captureImage({ target, maxDimension })`：`target` 为 `page:<n>` 或页码（默认第 1 页），离屏 Canvas 按 2 倍 CSS 尺寸渲染单页，受 `maxDimension` 与 1,600 万像素上限约束，不含工具栏；未知页返回 `target-not-found`，等待密码时返回 `encrypted-file`。

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)。
- 扩展名用于收集候选，实际选择按探测等级及同级注册顺序确定；MIME 仅作说明，详见[插件协议](../../../docs/viewer-plugin-protocol.md)。
- [样例目录](examples/README.md)：真实样例与 `./extract` 测试输入。

在仓库根目录运行插件测试：

```bash
pnpm test viewer/plugins/pdf
```

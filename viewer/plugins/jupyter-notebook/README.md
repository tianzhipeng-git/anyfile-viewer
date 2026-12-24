# Jupyter Notebook 查看器 (`jupyter-notebook`)

在浏览器本地查看 `.ipynb` Jupyter Notebook：按单元格展示 Markdown、代码、文本输出与内嵌输出图片（PNG / JPEG / 经安全清理的 SVG）。

## 基本介绍

- **插件 ID**：`jupyter-notebook`
- **格式入口**：`.ipynb`
- **能力**：按顺序渲染 code / markdown / raw 单元格及其输出（stream、execute_result、display_data、error），安全展示单元格内嵌 PNG/JPEG/GIF/WebP/BMP 与经清理的 SVG 图表。
- **数据处理**：文件在浏览器本地只读解析，不执行任何单元格代码或 HTML，不上传。

## 实现原理

1. [src/probe.ts](src/probe.ts) 读取有界的头/尾 128 KiB 分片，确认顶层 `nbformat` 与 `cells` 后返回等级 3。
2. [src/parser.ts](src/parser.ts) 将 UTF-8 JSON 解析为 `NotebookDocument`：校验 `nbformat` 与 `cells`，规整 string/string[] 形式的 `source` 与 `text`，收集并编号所有内嵌图片输出（`image:<n>` / `cell-<c>-output-<o>.<ext>`）。
3. [src/images.ts](src/images.ts) 提供有界 base64 图片解码与 SVG 安全清理（复用 `@anyfile/safe-svg-viewer/sanitize` 移除 `<script>`、事件属性、外链与不安全元素，拒绝 `<!DOCTYPE>`）。
4. [src/ui.ts](src/ui.ts) 用共享 Inspector UI Kit 展示 notebook 元数据与单元格内容；内嵌图片通过 `Blob` + `URL.createObjectURL` 渲染于 `<img>` 中（并在 `dispose()` 统一释放），受单图 16 MiB、总量 64 MiB 与 100 张图片上限保护。
5. [src/extract.ts](src/extract.ts) 提供 Agent 结构化提取、`openEntry` 附件提取与 Node 侧 `renderImage` 光栅解码（见下）。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/dev-binary-core` | 有界文件读取 |
| `@anyfile/safe-svg-viewer` | 子路径 `./sanitize` 安全清理内嵌 SVG 输出 |
| `@anyfile/viewer-protocol` | 插件协议、错误类型、`downscaleRgba` 与本地化辅助 |
| `@anyfile/viewer-rendering` | 子路径 `./png-decode` 为 Agent `renderImage` 提供 Node 侧 PNG 解码 |
| `@anyfile/viewer-ui` | 共享 Inspector UI Kit 原语与宿主主题变量 |
| `jpeg-js@0.4.4` | Node 侧 `renderImage` 的 JPEG 内嵌输出解码（BSD-3-Clause） |

没有 Worker、WASM 或网络请求。

## Agent extract

[src/extract.ts](src/extract.ts) 复用 `src/parser.ts` / `src/load.ts` / `src/images.ts`：

- `inspect`：nbformat 版本、kernel、语言、单元格分类计数、输出数、图片数、文件大小；最多列出 200 个 `cell:<n>` 与 100 个 `image:<n>`（`kind: "entry"`）目标（超出时 `targetsTruncated: true`）。
- `read` 目标：`cells`（Markdown 表格，`row:` 游标）；`cell:<n>`（单元格源码与输出，`line:` 游标，图片输出附带 `image:<n>` 目标引用，不展开 base64 避免上下文膨胀）；`image:<n>`（内嵌图片元数据摘要）。三类目标均支持 `filter`。
- `openEntry`：支持按 `image:<n>`、`entry:image:<n>` 或文件名（如 `cell-3-output-1.png`）提取内嵌图片原始字节（SVG 经安全清理后返回），供 `--entry` 递归路由至图片或 SVG 插件检查/读取。
- `renderImage`：支持默认首个光栅图片、`cell:<n>` 或 `image:<n>` 目标的 Node 原生 PNG/JPEG 解码与有界缩放（单图上限 16 MiB / 6400 万像素）；SVG 或无光栅图的目标返回 `unsupported-capability`（可经 `--entry` 或 Chromium 渲染）。

## 已知限制

- 输入最大 128 MiB；整份 JSON 一次性解析并常驻内存，不支持流式或虚拟列表。
- Markdown 与 HTML 输出以纯文本/源码展示，不解释 HTML 或执行任何脚本。
- Web 端单图上限 16 MiB、单文件最多渲染 100 张且总计不超过 64 MiB，超出或损坏图片回退为文本提示。
- 支持 nbformat ≥ 3 的常见 `.ipynb` 结构；不解析 Markdown 单元格的 `attachments`。

## 内容探测

[src/probe.ts](src/probe.ts) 读取有界的头/尾 128 KiB 分片，确认顶层 `nbformat` 数字与 `cells` 数组后返回等级 3；内容不符返回 0。

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)、[提取入口](src/extract.ts)。
- 扩展名用于收集候选，实际选择按探测等级及同级注册顺序确定；MIME 仅作说明，详见[插件协议](../../../docs/viewer-plugin-protocol.md)。
- [样例目录](examples/)。

在仓库根目录运行插件测试：

```bash
pnpm test viewer/plugins/jupyter-notebook
```

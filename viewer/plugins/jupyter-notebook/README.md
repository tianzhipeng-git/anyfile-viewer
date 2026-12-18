# Jupyter Notebook 查看器 (`jupyter-notebook`)

在浏览器本地查看 `.ipynb` Jupyter Notebook：按单元格展示 Markdown、代码与输出，并过滤内嵌图片。

## 基本介绍

- **插件 ID**：`jupyter-notebook`
- **格式入口**：`.ipynb`
- **能力**：按顺序渲染 code / markdown / raw 单元格及其输出（stream、execute_result、display_data、error）。
- **数据处理**：文件在浏览器本地只读解析，不执行任何单元格代码，不上传。

## 实现原理

1. [src/probe.ts](src/probe.ts) 读取有界的头/尾 128 KiB 分片，确认顶层 `nbformat` 与 `cells` 后返回等级 3。
2. [src/parser.ts](src/parser.ts) 将 UTF-8 JSON 解析为 `NotebookDocument`：校验 `nbformat` 与 `cells`，规整 string/string[] 形式的 `source` 与 `text`，统计单元格与输出。
3. [src/ui.ts](src/ui.ts) 用共享 Inspector UI Kit 展示 notebook 元数据（kernel、语言、单元格计数）和每个单元格的源码与输出文本；`image/*` 输出只显示占位与字节数，不渲染。
4. [src/extract.ts](src/extract.ts) 提供 Agent 结构化提取（见下）。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/dev-binary-core` | 有界文件读取 |
| `@anyfile/viewer-protocol` | 插件协议、错误类型与本地化辅助 |
| `@anyfile/viewer-ui` | 共享 Inspector UI Kit 原语与宿主主题变量 |

没有第三方解析器、Worker、WASM 或网络请求，仅使用浏览器 JSON 与 DOM API。

## Agent extract

[src/extract.ts](src/extract.ts) 复用 `src/parser.ts` / `src/load.ts` 的解析器：

- `inspect`：nbformat 版本、kernel、语言、单元格分类计数、输出数、图片数、文件大小；最多列出 200 个 `cell:<n>` 目标（超出时 `targetsTruncated: true`）。
- `read` 目标：`cells`（序号、类型、执行序号、行数、输出数、首行预览的 Markdown 表格，`row:` 游标）；`cell:<n>`（单元格源码与该格所有输出，`line:` 游标；错误输出带 traceback）。两类目标都支持 `filter`。内嵌图片仅显示占位与字节数，避免上下文膨胀。不支持 `render`。

## 已知限制

- 输入最大 128 MiB；整份 JSON 一次性解析并常驻内存，不支持流式或虚拟列表。
- Markdown 与 HTML 输出以纯文本/源码展示，不解释 HTML 或执行任何脚本。
- 内嵌图片仅显示字节占位，不显示图像；支持 nbformat ≥ 3 的常见 `.ipynb` 结构。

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

# 代码与文本查看器 (`ace-code-text`)

基于 Ace Editor（中小文件）与分块虚拟窗口（大文件）的源代码与纯文本只读预览插件。

## 基本介绍

- **插件 ID**：`ace-code-text`
- **支持格式**：100+ 扩展名（`.js`、`.ts`、`.py`、`.md`、`.json`、`.yaml`、`.log` 等）及特殊文件名（`Dockerfile`、`Makefile`、`.env` 等）
- **能力**：
  - `<= 4 MiB`：Ace Editor 语法高亮、行号、内置搜索框（`ext-searchbox`）
  - `4 MiB – 256 MiB`：按 256 KiB 有界分片读取的虚拟窗口预览（UTF-8 边界对齐、超长单行分段、顶部/上一屏/下一屏/末尾跳转与虚拟滚动，无需加载 Ace 或整文件入内存）
  - 两种模式均提供编码切换（UTF-8 / GBK / GB18030 / Big5 / Shift_JIS / EUC-JP / EUC-KR / Windows-1252 / UTF-16 LE / UTF-16 BE），默认按 BOM 嗅探，无 BOM 时按 UTF-8 解码；切换后重新解码当前内容
  - Agent `./extract`：只读提取（上限 16 MiB），支持 `inspect`（编码/语言/行数元数据）与按行分页、关键字过滤的 `read`，用于直接读取归档/邮件/PDF 内嵌文本与代码附件
- **MIME 声明（不参与路由）**：`text/*`、`application/json`、`application/xml`、`application/javascript`

## 实现原理

1. **打开分流**（`src/index.ts`）
   - 文件大小上限 256 MiB（读取前校验，超限抛出 `resource-limit`）
   - `<= 4 MiB`：通过 `readBlob` 解码为 UTF-8 字符串，动态加载 `ace-builds`、对应 `mode-{name}.js` 和 `ext-searchbox`，以只读模式打开（关闭光标、活动行高亮、自动换行和 Worker 校验）
   - `> 4 MiB`：转入大文件虚拟窗口预览（`src/large-text.ts` + `src/text-window.ts`），不加载 `ace-builds`

2. **大文件分块虚拟窗口**（`src/text-window.ts`、`src/large-text.ts`）
   - 仅按需读取 `<= 256 KiB` 字节窗口（`file.slice()` + `readBlob()`），按 UTF-8 字符边界与换行边界对齐
   - 超长物理行（`> 2048` 字节，如单行压缩 JSON）按 UTF-8 边界拆分为续行展示，避免浏览器布局卡顿
   - 仅渲染当前视口可见行与少量 overscan DOM 节点，首屏窗口保留精确 1-based 行号，跨窗口跳转展示字节偏移与位置百分比

3. **样式**
   - 使用 viewer 主题变量（背景、前景、表面、边框、强调色、危险色）并通过 `color-mix()` 适配深浅主题

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/viewer-protocol` | 插件协议、有界流读取、错误类型与本地化辅助 |
| `ace-builds@1.44.0` | `<= 4 MiB` 文件的只读代码编辑器与语法高亮 |

Ace 核心与高亮模式文件均按需动态加载，不一次性打入首包；大文件虚拟窗口模式不加载 Ace。

## 已知限制

- 256 MiB 文件大小硬上限
- 超过 4 MiB 的大文件以纯文本虚拟窗口预览，不提供语法高亮与内置全文搜索框
- 编码需在工具栏手动切换，不自动识别 GBK/Shift-JIS 等非 BOM 编码；超大文件中跨窗口边界的多字节字符可能显示为替换字符
- 只读预览，不可编辑
- 未知扩展名回退到 `plain_text`，无高亮
- 关闭 Ace Worker，JSON 等语法的实时校验不可用
- CSV 与 excel / data 插件存在候选重叠，先比较 probe 等级，同级再按注册顺序选择；当前 code Manifest 未声明 `.tsv`
- Markdown 仅语法高亮，不渲染为 HTML

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)、[分块文本窗口](src/text-window.ts)、[大文件虚拟窗口](src/large-text.ts)。
- 扩展名用于收集候选，实际选择按探测等级及同级注册顺序确定；MIME 仅作说明，详见[插件协议](../../../docs/viewer-plugin-protocol.md)。

在仓库根目录运行插件测试：

```bash
pnpm test viewer/plugins/code
```

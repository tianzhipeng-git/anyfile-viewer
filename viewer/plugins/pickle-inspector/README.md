# Python pickle 检查器 (`pickle-inspector`)

## 基本介绍

- **插件 ID**：`pickle-inspector`
- **格式入口**：`.pkl` / `.pickle` / `.pt` / `.pth`（Python pickle 协议 0–5 与 PyTorch ZIP 检查点）

在浏览器本地静态检查 Python pickle：逐条列出操作码（偏移、名称与参数）、汇总 `GLOBAL` / `STACK_GLOBAL` 全局引用并把常见代码执行入口标成可疑，读取 PyTorch ZIP 检查点的 `data.pkl` 与归档条目。**只看字节，不加载、不还原对象、不执行任何内容。** 支持协议 0（文本）、1–3、4（`FRAME`）与 5（`BYTEARRAY8` 等）。

## 实现原理

- `src/probe.ts`：有界读取文件头 64 KiB。ZIP 魔数且含 `data.pkl` 条目名（PyTorch 检查点）或 `PROTO` 魔数开头（`0x80` + 协议 2–5）直接返回 2；其余输入用 `scanPickleBytes` 验证文件头是否成一条合法操作码流（覆盖协议 0 文本流）。
- `src/parser.ts`：`BinaryCursor` 按块读取并跳过字符串/字节载荷（不读入内存），按 `pickletools` 操作码表解析协议 0–5；解析 `GLOBAL` / `INST` 的模块与名称，并对 `STACK_GLOBAL` 按前置字符串字面量解析引用；`isSuspiciousGlobal` 对 `os`/`posix`/`subprocess`/`ctypes`/`importlib` 等模块与 `builtins.eval` 等名称做启发式标记。ZIP 检查点经 `@zip.js/zip.js` 只读归档目录与 `data.pkl` 条目。上限：原始 pickle 256 MiB、20,000 个操作码、ZIP 条目 1,000 个、`data.pkl` 64 MiB。
- `src/ui.ts`：复用 `@anyfile/viewer-ui` 的 Inspector 壳层、键值卡与数据表，展示概览、可疑告警、全局引用表、归档条目表与操作码表（界面最多显示 200 个引用 / 200 个条目 / 500 个操作码）。
- `src/extract.ts`：`inspect` 输出容器、协议版本、操作码/全局引用/可疑引用计数、memo 写入、张量重建调用计数与归档路径；`read` 提供 `globals`、`opcodes` 与（ZIP 检查点的）`entries` 三个 Markdown 表目标，支持 `filter` 与 `row:` 游标分页。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/viewer-protocol` | 插件协议、错误类型与 `./extract` 分页工具 |
| `@anyfile/viewer-ui` | Inspector UI 原语与数据表 |
| `@anyfile/dev-binary-core` | 有界 `BinaryCursor` / `FileByteSource` |
| `@zip.js/zip.js` | 读取 PyTorch ZIP 检查点目录与 `data.pkl` |

没有 Worker、WASM、运行时资产或网络请求。

## 已知限制

- 只做静态结构检查：不还原对象值（张量不去引用存储、不显示数值），也不执行任何操作。
- 「可疑」只是启发式提示（常见代码执行入口的静态名单），不是恶意判定。
- 旧版 `torch.save(..., _use_new_zipfile_serialization=False)` 的多段 pickle 流只解析第一段；`.pt` / `.pth` 以 PyTorch ZIP 检查点（`data.pkl`）为主。
- 原始 pickle 输入上限 256 MiB，扫描最多 20,000 个操作码；超过后标记截断。

## 开发与验证

- [格式声明](src/manifest.ts)、[探测](src/probe.ts)、[解析器](src/parser.ts)、[视图](src/ui.ts)、[提取器](src/extract.ts)。
- [样例目录](examples/)：由 Python 3.11 的 `pickle` 与 PyTorch 2.2 的 `torch.save` 生成，以及原创负样例。

```bash
pnpm test viewer/plugins/pickle-inspector
```

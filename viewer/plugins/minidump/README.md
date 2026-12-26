# 崩溃转储查看器 (`minidump`)

## 基本介绍

- **插件 ID**：`minidump`
- **格式入口**：`.dmp`、`.mdmp`

在浏览器中只读查看 Minidump 崩溃转储（Windows、Breakpad、Crashpad 写入的 `MDMP` 容器）：崩溃异常（代码、名称、地址、参数、出错线程）、线程列表、已加载模块、已捕获内存范围、系统与进程摘要，以及完整的流目录。文件不上传，不解析符号，不执行其中任何内容。

## 实现原理

1. `src/probe.ts` 只读前 32 字节 `MINIDUMP_HEADER`：校验 `MDMP` 签名、流数量（1–256）与流目录是否落在文件内，命中返回等级 3；`PAGEDUMP` 内核转储、截断与伪装文件返回 0。
2. `src/minidump.ts` 按字节范围随机读取：先读头部与 `MINIDUMP_DIRECTORY`，再只取所需诊断流（ThreadList、ModuleList、MemoryList/Memory64List、Exception、SystemInfo、MiscInfo、MemoryInfoList、ThreadNames），单流读取上限 4 MiB；越界引用、未知流类型与截断的流只记入提示，不阻断查看。
3. `src/descriptors.ts` 负责枚举与格式化：流类型名、CPU 架构、平台、产品套件、Windows 异常码与 Breakpad POSIX 信号名、`FILETIME`/`epoch` 时间。
4. `src/ui.ts` 用共享 Inspector UI Kit 渲染概览、异常、线程、模块、内存与流目录；表格支持即时筛选，超过 400 行时按需展开。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/viewer-protocol` | 插件协议、错误类型、`readBlob` 与本地化辅助 |
| `@anyfile/viewer-ui` | 共享 Inspector UI Kit 原语与宿主主题变量 |

没有第三方解析器、Worker、WASM 或网络请求，仅使用 `DataView`/`TextDecoder`/Blob 分片。

## 已知限制

- 只读检查：不编辑、不上传，也不解析符号或还原调用栈。
- 仅支持 Minidump（`MDMP`）；Windows 内核转储（`PAGEDUMP`）与完整内存转储不支持，会退回十六进制查看器。
- 输入上限 512 MiB；单流读取上限 4 MiB，超出部分只读取前段字节并在界面与 `inspect` 中标注。
- 线程、模块、内存范围分别最多解析 4096 / 2048 / 4096 条，线程名与模块名最多读取 512 个。
- 不支持 `renderImage`：转储没有可直接出图的像素内容。

## Agent extract

[src/extract.ts](src/extract.ts)（`./extract`）复用同一份 `parseMinidump()`，经 `context.file` 分片读取。

- `inspect`：格式、文件大小、转储版本与时间、架构、操作系统、进程 ID、异常代码/名称/地址、线程/模块/内存范围/流数量与提示。
- `read`（`row:` 游标分页的 Markdown 表，全部支持 `filter`）：`overview`（默认）、`exception`、`threads`、`modules`、`memory`、`streams`。
- 不支持：`query`、`renderImage`、`openEntry`。

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)。
- [样例目录](examples/)：`windows-x86-crash.dmp`（Google Breakpad 测试集，Windows x86 访问违例转储）。

```bash
pnpm test viewer/plugins/minidump
```

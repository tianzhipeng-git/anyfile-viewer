# 压缩与归档元数据查看器 (`archive-metadata-viewer`)

读取压缩/归档文件的**容器级元数据**（目录、头部字段、包装流信息），不解压展示内部文件内容。

## 基本介绍

- **插件 ID**：`archive-metadata-viewer`
- ZIP、ZIP 派生包、JMOD、7z、RAR、TAR 与压缩 TAR（`.tar.gz`/`.tgz`/`.crate`/`.tar.bz2`/`.tbz2`/`.tbz`/`.tar.xz`/`.txz`/`.tar.zst`/`.tar.zstd`/`.tzst`）返回等级 2；只展示压缩包装信息的格式返回等级 1。
- 压缩 TAR 使用流式解压扫描内部 TAR 条目头并支持按需读取单个成员，不读取包清单或执行包内内容。
- `.egg`、`.pyz`、`.pyzw`、JAR、Wheel 与 NuGet 只复用通用目录 UI，不增加生态专属语义。
- **支持格式**：
  - ZIP 及派生（`.zip`、`.jar`、`.docx`、`.apk` 等）
  - 7z（`.7z`、`.cb7`，通过复用 `comic-archive` 的 libarchive + liblzma WASM 读取目录与单个成员）
  - RAR 4.x / 5.x（`.rar`，含有界 SFX 签名扫描）
  - TAR（`.tar`）
  - 独立压缩流：gzip、XZ、Zstandard、bzip2、LZ4、zlib、raw DEFLATE、Brotli
  - 复合名如 `.tar.gz`、`.tar.bz2`、`.tar.xz`、`.tar.zst`（及 `.tgz`、`.tbz2`、`.txz`、`.tzst` 等）
- **能力**：列出 ZIP/TAR 条目；解析各压缩格式的头部/尾部字段；标注检测方式（扩展名 vs 魔数）
- **示例文件**：`examples/`（运行 `scripts/generate-examples.mjs` 可重新生成）

## 实现原理

1. **格式识别**（`src/format-registry.ts`）
   - 优先按扩展名匹配，再用文件头魔数交叉验证
   - 扩展名与魔数不一致时，以魔数为准并标注

2. **按需读取**（`src/range-reader.ts`）
   - 对 `File` 做 range 读取，避免整文件加载
   - 支持 `AbortSignal` 取消

3. **分格式解析**
   - **ZIP**（`src/zip-adapter.ts`）：`@zip.js/zip.js` 读取中央目录与条目元数据
   - **7z**（`src/parsers/seven-zip.ts`、`src/seven-zip.worker.ts`、`src/seven-zip-client.ts`）：先以纯 TS 校验 32 字节起始头 CRC 与下一头偏移，再通过同源 `/vendor/comic-archive/3.8.9-anyfile.1/` libarchive WASM（Web 端走独立 Worker，Agent 端经 `context.vendor` 加载）列出目录并按需读取单个成员
   - **RAR**（`src/parsers/rar.ts`）：顺序读取 RAR4/RAR5 头部，按记录长度跳过压缩数据
   - **TAR**（`src/parsers/tar.ts`）：自研解析 POSIX/PAX 头、符号链接等
   - **压缩 TAR**（[src/parsers/compressed-tar.ts](src/parsers/compressed-tar.ts)）：流式解压 gzip（`DecompressionStream`）、bzip2（自研 [bzip2-stream.ts](src/parsers/bzip2-stream.ts)）、XZ（自研 [xz-stream.ts](src/parsers/xz-stream.ts) + [lzma2.ts](src/parsers/lzma2.ts)）与 Zstandard（`fzstd` + [zstd-stream.ts](src/parsers/zstd-stream.ts)）并扫描内部 TAR 头部
   - **包装流**（`src/parsers/wrappers.ts`）：自研解析 gzip/XZ/zstd/bzip2 等头部与尾部字段

4. **UI**（`src/ui/`）
   - 结构化展示格式名、检测依据、字段表、条目列表（ZIP/RAR/TAR）及限制说明

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/runtime-assets` | 动态加载同源/本地 libarchive WASM 运行时 |
| `@anyfile/viewer-protocol` | 插件协议、错误类型与本地化辅助 |
| `@anyfile/viewer-ui` | 共享 Inspector UI Kit 原语与宿主主题变量 |
| `@zip.js/zip.js@2.8.60` | ZIP 目录读取与所需条目解压 |
| `fzstd@0.1.1` | `.tar.zst`/`.tar.zstd`/`.tzst` 流式 Zstandard 解压 |
| `libarchive 3.8.9` + `liblzma 5.8.3`（`/vendor/comic-archive/3.8.9-anyfile.1/`） | 7z 目录读取与 7z / RAR 单个成员只读解压 |

TAR、bzip2、XZ/LZMA2 与各压缩包装格式的解析为项目内自研；gzip TAR 扫描使用浏览器 `DecompressionStream`。此外，本包向电子书插件导出受限的归档读取工具，这些工具的解压用途与本插件元数据界面分开。

## Agent extract

[src/extract.ts](src/extract.ts) 在 Node worker 内复用 [src/parse.ts](src/parse.ts) 的同一套解析器，经 `File` 区间读取，不整包载入：

- `inspect`：格式、条目/文件/目录数、总大小与压缩后大小、压缩方法、加密与不安全路径计数、容器字段。
- `read` 目标：`entries`（路径、类型、大小、压缩后大小、时间、方法、备注的 Markdown 表格，`row:` 游标，支持 `filter`）；`fields`（容器字段列表）；`entry:<path>`（单个成员正文，最多解压前 1 MiB，`offset:` 游标分页；二进制成员只报告大小）。默认读 `entries`，无条目时读 `fields`。
- 成员正文与 `--entry`（`openEntry`）支持 ZIP 派生/JMOD 的 Stored/Deflate 条目、7z 与 RAR 4.x/5.x（128 MiB 输入上限内，含 SFX 偏移）、TAR 与压缩 TAR（`.tar.gz`/`.tar.bz2`/`.tar.xz`/`.tar.zst` 及别名）；`inspect` 最多列出 50 个成员目标。加密 ZIP / 7z / RAR 成员或加密 7z / RAR 文件头返回 `encrypted-file`。不支持 `render`。

## 已知限制

- **复合归档**：`.tar.gz`/`.tgz`/`.crate`、`.tar.bz2`/`.tbz2`/`.tbz`、`.tar.xz`/`.txz`、`.tar.zst`/`.tar.zstd`/`.tzst` 可流式扫描内部 TAR 目录并按需读取单个成员；解压上限 512 MiB 与 1000:1 比例护栏（小文件容许至少 1 MiB；XZ 字典上限 64 MiB、Zstandard 帧窗口上限 128 MiB）；`.tar.lz4` 目前仅展示外层包装信息；非资源超限的内部扫描失败会回退到外层包装元数据。
- **raw DEFLATE / Brotli**：无独立容器目录，只能展示流级元数据
- **加密 ZIP**：普通条目加密仍可列出未加密中央目录中的元数据；中央目录加密时仅显示限制说明，不请求密码，也不解密内容。
- **7z**：输入上限 128 MiB；文件头加密时仅展示 32 字节起始头元数据与限制说明，不解密条目或文件头；不支持分卷 7z。
- **RAR**：Web 端只展示目录元数据；Agent `./extract` 通过 libarchive WASM 按需解压单个成员（128 MiB 输入上限）；文件头加密时无法列出目录；分卷归档只展示当前所选卷
- **超大归档**：ZIP 中央目录或 TAR 头扫描可能较慢，但设计上避免全量读入
- 部分扩展名（如 `.docx`）在此插件中仅作为 ZIP 容器识别，实际文档预览由对应 Office 插件负责

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)。
- 扩展名用于收集候选，实际选择按探测等级及同级注册顺序确定；MIME 仅作说明，详见[插件协议](../../../docs/viewer-plugin-protocol.md)。
- [样例说明](examples/README.md)：查看样例范围、来源或生成方法。

在仓库根目录运行插件测试：

```bash
pnpm test viewer/plugins/archive
```

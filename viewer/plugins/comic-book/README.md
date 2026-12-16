# 漫画阅读器 (`comic-book-reader`)

从漫画归档中按页读取图片，在浏览器本地阅读。

## 基本介绍

- **插件 ID**：`comic-book-reader`
- **格式入口**：`.cbz`、`.cbr`、`.cb7`、`.cbt`
- **能力**：CBZ、CBR、CB7、CBT；自然文件名排序、单页/跨页阅读及 ComicInfo 阅读方向信息。
- **数据处理**：文件在浏览器本地只读处理，不上传。

## 实现原理

1. [src/archive-source.ts](src/archive-source.ts) 将 CBZ 路由到 ZIP、CBT 路由到 TAR，CBR/CB7 按需加载压缩归档 Worker。
2. [src/model.ts](src/model.ts) 筛选 JPEG、PNG、GIF、WebP、AVIF 图片，跳过隐藏路径，并解析 ComicInfo.xml 的封面、跨页和 RTL 信息。
3. [src/viewport.ts](src/viewport.ts) 按需读取、解码和回收页面，最多保留 5 个活动页面。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/viewer-protocol` | 插件协议、错误类型与本地化辅助 |
| `@anyfile/archive-metadata-viewer` | 复用电子书归档读取及 Worker 通信 |
| `@anyfile/browser-image-viewer` | 复用浏览器图片识别与解码 |
| `@anyfile/viewer-rendering` | 共享 Node 侧 PNG 解码（`./png-decode`） |
| `jpeg-js` | Node 侧 `renderImage` 的 JPEG 解码 |

CBR/CB7 额外使用源码构建的 libarchive Worker/WASM；ZIP 和图片能力复用已有插件的专用导出。

## 已知限制

- 最多 5000 页、单页编码数据 16 MiB、单页 800 万像素；归档读取还有独立解压和条目限制。
- 不支持加密归档；Web 端图片解码取决于浏览器，不包含 OCR 或文本提取；Agent `renderImage` 仅解码 PNG 与 JPEG 页面。
- CBR/CB7 压缩输入最大 128 MiB，需要部署 `/vendor/comic-archive/3.8.9-anyfile.1/` 下的 libarchive WASM 资产；不提供归档提取或编辑。

## Agent 提取（`./extract`）

[src/extract.ts](src/extract.ts) 在 Node 中复用同一归档读取（ZIP / TAR 按需随机读取；CBR/CB7 用 [src/compressed-archive.ts](src/compressed-archive.ts) 与浏览器 Worker 共用的 libarchive WASM，从本地 vendor 缓存加载）与 `parseComic()`：

- `inspect`：归档格式、页数、图片总字节与类型统计、阅读方向、ComicInfo.xml 的简单字段（Series、Title、Number、Writer、Summary…）；目标为 `info`、`pages` 与最多 200 个 `page:N` 单页目标（超出时 `targetsTruncated`，其余页仍可用 `page:N`）。
- `read`：省略 `target` 时为元数据 + 页面表（`line:` 游标）；`info` 只读元数据；`pages` 为 Markdown 表（序号、图片路径、字节数、ComicInfo 页面类型、跨页），`row:` 游标；`page:N` 为单页元数据。均支持 `filter`。
- `renderImage`：`page:N` 或省略时取第 1 页，按像素返回 PNG/JPEG 页面（`maxDimension` 有界），无需 Chromium；其他页面格式返回 `unsupported-capability`。
- `openEntry`：`entry` 传页面路径（如 `pages/01.jpg`）或 `page:N`，返回该页图片字节与文件名，受 `maxBytes` 限制。
- 加密归档返回 `encrypted-file`；不输出 OCR 文本。

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)。
- 扩展名用于收集候选，实际选择按探测等级及同级注册顺序确定；MIME 仅作说明，详见[插件协议](../../../docs/viewer-plugin-protocol.md)。
- 真实样例（CBZ/CBR/CB7/CBT）见 [examples/](examples/README.md)；异常归档与边界用例在测试中内存构造。

在仓库根目录运行插件测试：

```bash
pnpm test viewer/plugins/comic-book
```

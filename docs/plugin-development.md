# 插件开发清单

新增格式或插件时按本文执行。接口语义见[插件协议](viewer-plugin-protocol.md)，UI 与验收细节见[渲染规范](viewer-rendering-guidelines.md)，Worker/WASM/资产见[加载部署约定](viewer-loading-and-deployment.md)。

## 1. 先决定放在哪里

- 同一解析器或渲染链路能覆盖的新扩展名，扩展现有插件的 Manifest，不新建插件。
- 只有解析/渲染链路独立时才新建插件。两个以上插件需要的代码放进 `viewer/*` 共享包；只有一个调用方时可通过源插件 `package.json` 的子路径 `exports` 暴露，禁止导入其他插件的根入口（完整查看器）。
- 依赖大型 WASM、GPL 等传染性许可证或自建二进制前，先读[源码构建规范](viewer-source-built-dependencies.md)。

## 2. 插件目录

```
viewer/plugins/<dir>/
  package.json          # name @anyfile/<x>-viewer；exports: ".", "./manifest", "./probe", "./browser-probe"（如有）, "./extract"（如有）
  policy.json           # 声明 domain、fileKind（文件树图标分类）、pwa（桌面文件关联或 false/"shared"）与 runtimeSets（无运行时资产写 []）
  README.md             # 当前能力、实现、依赖、限制、验证命令；不写日期和验证流水
  examples/             # 真实样例 + README.md（来源、许可证、每个文件的用途）
  src/manifest.ts       # 纯数据，只能导入 @anyfile/viewer-protocol 和本地纯数据
  src/probe.ts          # 有界读头/尾分片（<= 1 MiB，禁止整文件读取），不加载解析器/渲染器，严禁访问浏览器专属全局；probe 入口体积预算 20 KiB gzip、不得静态导入重型运行时
  src/browser-probe.ts  # 可选：需检测浏览器能力（如 WebCodecs）时才建，仅 Web 宿主调用
  src/extract.ts        # 可选：Node 结构化提取 / 只读 SQL / 纯像素解码（按 I/O 策略选用 context.source 或惰性 context.file，经共享 XML 与 context.vendor）
  src/index.ts          # 导出 FileViewerPlugin（open() 与可选 captureImage()）
  src/*.test.ts         # 浏览器测试；导出 ./extract 时须另含 // @vitest-environment node 合规测试
```

参考实现：结构/元数据检查插件优先使用 `@anyfile/viewer-ui` Inspector UI Kit（参考 `torrent`、`ml-weights`、`har`、`dev-native-binary`），Worker + WASM 看 `mpp` / `stat-data`，Canvas/视口看 `dicom`，三维看 `ifc`；Agent `./extract` 样板看 `plist`（纯 JS）、`sqlite` / `duckdb`（只读 SQL）、`pst`（随机读）、`stat-data`（WASM + `context.vendor`）、`hdr-image` / `photoshop`（纯像素 `renderImage`）；`captureImage()` 看 `ofd` / `cad-2d` / `@anyfile/rendering-3d`。

## 3. 接线清单

单插件接线只需改动以下 3 处代码文件（再执行 `pnpm generate:plugins` 生成所有派生注册表、映射与 `docs/format-matrix.md`）：

| 位置 | 内容 | 门禁 |
|---|---|---|
| 根 `package.json` | `"@anyfile/<x>": "workspace:*"`，新增插件包后须执行 `pnpm install` 生成 workspace 软链 | check:repo |
| `viewer/registry/package.json` | `"@anyfile/<x>": "workspace:*"` | check:repo |
| `viewer/registry/src/groups/<domain>.ts` | 登记 Manifest、显式路由顺序、`./probe`（与可选 `./browser-probe`）；需与 `policy.json` 的 `domain` 一致 | check:repo |
| `pnpm generate:plugins`（自动生成） | 根据各插件 `policy.json` 与 `manifest.ts` 自动生成 `src/lib/viewer-registrations.ts`、`src/content/manifests.ts`、`src/lib/plugin-taxonomy.ts`、`src/lib/pwa/file-handlers.ts` 与 `docs/format-matrix.md` | check:repo |
| `src/lib/viewer-routing/<domain>.test.ts` | 补充该领域路由用例（`registry.test.ts` 自动校验 `./probe` 接线） | test |
| `src/content/plugins.ts`、`src/content/formats/` | 站点插件页与格式页编辑文案（中英文；`viewer-copy.test.ts` 限制 `searchTitle <= 65`、`description <= 170` 且禁用技术术语） | test |
| `scripts/prepare-*-assets.mjs`、`THIRD_PARTY_NOTICES.md` | 仅有运行时资产时 | build |
| 领域架构与支持矩阵（`docs/domains/*.md`，如 `docs/domains/3d.md`） | 新格式的等级与验证状态 | 人工 |

> `@anyfile/agent` 的 `./extract`、`anyfile formats` 能力清单、`renderer-host` 与 vendor 插件映射由 `pnpm generate:agent` 自动扫描生成，无需手工维护中央总表。插件源码动态加载运行时资产统一使用 `@anyfile/runtime-assets` 的 `importRuntime(url)`，XML 解析统一使用 `@anyfile/runtime-assets` 的共享 XML 接口（不直接调用全局 `DOMParser`），严禁 `new URL("*.wasm", import.meta.url)`。

## 4. I/O 与内存策略

核心原则：**不要通过把大文件格式硬砍到 16 MiB 并报错拒读来规避内存问题**（详见[插件协议第 11 节](viewer-plugin-protocol.md)）：

| 情况 / 层级 | 适用范围 | 推荐方式与约束 |
|---|---|---|
| **天然小体积格式（缓冲全读）** | 现实中极少超过十几 MiB 的格式（配置、种子、日历/联系人等） | 设置合理小上限（如 `<= 16–32 MiB`），读取前检查 `size > MAX` 并抛 `resource-limit` |
| **大文件格式——优先随机分片读** | 索引型、容器型或二进制格式（ZIP/Office/PDF/SQLite/PST/WASM 等） | 惰性 `file.slice()` 或 `source.read(offset, length)` / `readSync()` / `filePath`。Agent `./extract` 允许复用基于 `file.slice()` 的 Web 解析器（Node `openAsBlob` 惰性读盘）；原生引擎用 `filePath`，WASM 用 `readSync()` / `mountEmscripten()` |
| **大文件格式——优先分块流式读** | 顺序文本/行/记录或大 JSON/XML/网格格式（IFC/STEP、日志、CSV、HAR、DXF、OBJ 等） | `context.source.read()` 或 `file.stream()` 按 `256–512 KiB` 分块 + `TextDecoder({ stream: true })`，必要时迁入 Worker；单条记录与输出集合有界 |
| **暂无法流式化的大文件格式（受限全读）** | 现实中常超过 16–32 MiB、但当前第三方解析器不支持流式的格式 | **保留合理的大文件上限（如 128–256 MiB）**，必要时加大内存预算，不靠砍小上限降级能力；读取前仍须校验 `size > MAX` 避免无界盲读，并将流式/Worker 重构记入 `ROADMAP.md` |

- **Web `probe()` 分片规则**：`probe()` 仅读取有界文件头或文件尾分片（`<= 1 MiB`），严禁整文件读取。

### Worker 执行约定

CPU 密集或大体数据的解析/解码（几何、图像像素、体数据等）默认在 Web Worker 中执行，避免阻塞主线程：

- **一次性任务**用 `@anyfile/runtime-assets` 的 `runWorkerTask({ createWorker, request, transfer, signal, timeoutMs, ... })`：它创建独立 Worker、传入 `AbortSignal`/超时、把 Worker 回传的 `{ result }` 解包、把 `{ error: { code, message } }` 还原为 `ViewerError`，并在结束（成功/失败/超时/abort）时必定 `terminate()`。Worker 端应回传 `{ result }` 或 `{ error }` 信封，并把大缓冲放进 `transfer`。
- **多次请求/响应**（同一 Worker 上多次调用）用 `createWorkerRpcClient`，自行管理 `dispose()`。
- 需要工作区伴生文件（如 `.nhdr` 外部数据，走主线程 RPC）而无法在 Worker 内完成读取的分支，可在主线程解析或先取字节再交给 Worker。
- **`./extract` 在 Node 侧恒为主线程同步/异步执行**，不复用浏览器 Worker；Web 与 `./extract` 共享同一份纯解析逻辑（`parseXxxBytes`），Worker 仅是 Web 侧的执行外壳。

## 5. 真实样例

- 每个插件必须在 `examples/`（或 `fixtures/`）提供至少一个真实格式文件。优先使用上游测试集、可再分发公开样例或用真实软件/库生成的原创文件；手写字节只用于单元测试内的边界构造。
- 单文件不超过 2 MiB（check:repo 强制），尽量小于 512 KiB。大文件、私有文件和公开下载集合通过环境变量启用的测试读取本地路径，例如 `IFC_TEST_FILE=/abs/model.ifc pnpm test viewer/plugins/ifc`；测试不联网。
- 负样例文件名包含 `disguised`、`truncated`、`corrupt`、`invalid`、`unsupported` 或 `counterexample`。其余样例由 [plugin-examples.test.ts](../src/lib/plugin-examples.test.ts) 自动检查必须路由到本插件。

- 可选（仅本机宿主环境）：用非程序生成的真实文件在 `~/Desktop/anyfile-examples/`（不入库）做补充验证；沙箱环境中无法访问宿主机目录时可跳过并在说明中注明。

## 6. 确定性测试

用 `@anyfile/viewer-test` 的 `createViewerTestContext`、`createTrackedFile`、`truncated` 等工具。每个插件至少覆盖：

- **真实样例**：probe 返回预期等级；能在 Node/happy-dom 中运行的解析器，对真实样例断言解析出的具体内容（页数、尺寸、文本、节点数等），不只断言“没有抛错”。
- **拒绝**：损坏、截断、伪装扩展名的输入在 probe 返回 0 或 `open()` 以正确 `ViewerError` code reject，且容器内无残留。
- **上限**：超过输入/解码预算时返回 `resource-limit`；probe 只读有界范围（`assertReadsWithin`）。
- **生命周期**：opening 中 abort、active 后 abort、`dispose()` 重复调用；之后不再更新 DOM、不报告进度，Worker/Object URL/监听器已释放。
- 依赖浏览器能力（WebGL、WebCodecs、Canvas 像素）的部分可以 mock 渲染器，但解析层仍需用真实样例测试。
- 读取有界输入使用 `@anyfile/viewer-protocol` 的 `readBlob` / `abortError`，不要在插件内复制；implement `reportPreview` 的插件用 `@anyfile/viewer-test` 的 `expectPreviewReported(test, kinds)` 断言恰好一次成功信号。
- **Agent 提取合规**：凡在 `package.json` 导出 `./extract` 的插件，必须提供 `// @vitest-environment node` 测试文件并接入 `examples/` 真实样例，使用 `@anyfile/viewer-test` 的 `assertExtractorCompliance()` 校验 `inspect`/`read`（及可选 `query`/`renderImage`）、分页终止、字节上限、取消、错误码与零网络请求（`check:repo` 强制）。
- **测试环境注意点**：Vitest 以插件目录为 CWD（读样例用 `examples/...` 而非 `viewer/plugins/<dir>/examples/...`）；TS 5.9 下传给 `Blob`/`File` 的 `Uint8Array` 须以 `ArrayBuffer` 为底（如 `bytes.slice()`）。

不写快照测试、不测第三方库自身行为、不为一次性排查留下测试。

## 7. 浏览器验收

Agent 环境的无头浏览器无法可靠使用文件选择器和 WebGL，不作为合规依据。改动 WebGL/3D Shader 或站点壳层布局时，可按需运行 `pnpm smoke:webgl` 做真实浏览器非空像素与控制台错误冒烟检查；涉及 Canvas/WebGL/媒体播放/滚动布局的改动，仍在提交说明中列出“需人工浏览器验收”的样例和检查点（打开、缩放/翻页、窄窗口、切换文件、错误状态），由每周 dev→main review 统一执行。

## 8. 完成定义

- `pnpm check` 通过；改动涉及注册、依赖、Worker/WASM、资产或 `next.config.ts` 时 `pnpm build` 也通过。
- 新增或更新 `r2` 运行时资产时，按[加载部署约定](viewer-loading-and-deployment.md#上传运行时资产到-r2)参考 `cloudflare` skill 使用 `wrangler` 上传至 `anyfile-bucket` 并验证线上返回 HTTP 200。
- 插件 README 与支持矩阵反映当前能力；没有新增日期化的验证记录或证据文件。
- 没有为了通过门禁而放宽预算、跳过或删除测试；确需调整时在提交说明中给出理由。

# 格式查看器插件协议 v2

本文定义宿主与插件之间的接口、路由和生命周期。类型与校验实现见 [viewer/protocol](../viewer/protocol/src/index.ts)，注册入口见 [viewer-registrations.ts](../src/lib/viewer-registrations.ts)。

具体布局见[渲染规范](viewer-rendering-guidelines.md)，代码与资产加载见[加载部署约定](viewer-loading-and-deployment.md)，共享包边界见[共享 UI 与渲染架构](viewer-ui-and-rendering-architecture.md)。这些文档保留有效约束；格式覆盖、待办和验证记录放在各领域文档中。

## 1. 范围与职责

Web 宿主只在浏览器本地读取和查看文件，不上传、不编辑、不转换或导出；Agent 宿主（`@anyfile/agent`）在同一多格式引擎之上提供本地只读的结构化文本提取、只读 SQL 查询与有界 PNG 出图，文件内容同样不离开本机。优先扩大有实际价值的格式覆盖，同时保持轻量和有界资源使用。

- **Web 宿主**：取得本地文件与目录权限，或通过[公开 URL 入口](public-file-embedding.md)无凭据读取用户指定的公开 HTTPS 单文件，维护文件选择与工作区，筛选和排序插件，加载选中的实现，提供容器、打开遮罩和生命周期管理。
- **Agent 宿主**：在受控 `worker_threads` 与离线本地渲染宿主中运行插件 `./probe`、`./extract` 与可选 `captureImage()`，对外提供 Skill + CLI 与 MCP 两种只读接入。
- **插件**：校验和解析文件，在 Web 侧建立 UI 并管理交互与资源释放，在 Agent 侧按需通过 `./extract` 提供结构化提取或纯像素解码。
- **共享包**：复用已稳定的 UI、解析、路由注册或运行时能力，不改变宿主协议，也不作为候选插件注册。

协议不依赖 React 或其他 UI 框架，不规定统一工具栏、渲染器、Worker 实现、插件间通信或状态持久化。

## 2. Manifest

```ts
interface ViewerPluginManifest {
  readonly protocolVersion: 2;
  readonly id: string;
  readonly name: LocalizedText;
  readonly formats: readonly SupportedFormat[];
  readonly workspaceAccess: "none" | "optional" | "required";
}

interface SupportedFormat {
  readonly name: LocalizedText;
  readonly extensions: readonly string[];
  readonly fileNames?: readonly string[];
  readonly mimeTypes?: readonly string[];
}
```

- `id` 全站唯一，使用小写字母、数字和单连字符分段。
- 每条格式至少声明一个扩展名或完整文件名。扩展名小写、带前导点，支持 `.tar.gz` 等复合扩展名；`"*"` 匹配任意文件。
- `fileNames` 是不含路径分隔符的完整文件名；文件名和扩展名匹配均不区分大小写。
- `mimeTypes` 只作展示，不参与路由。同一插件匹配多条规则时只出现一次。
- `LocalizedText` 英语名称必填，未提供的语言回退英语；仓库 i18n 测试另外要求插件及格式具有非空简体中文名称。
- Manifest 只能包含纯数据和类型，不得导入运行时文案、probe、完整插件、Worker/WASM 或访问浏览器全局。

新增插件还需在 [file-type-icon.tsx](../src/components/file-type-icon.tsx) 中加入文件树语义分类，并通过对应覆盖测试；图标不是协议字段。

## 3. 注册与加载

```ts
interface ProbeViewerContext {
  readonly file: File;
  readonly signal: AbortSignal;
}

interface ViewerPluginRegistration {
  readonly manifest: ViewerPluginManifest;
  probe?(context: ProbeViewerContext): Promise<ViewerSupportLevel>;
  load(): Promise<FileViewerPlugin>;
}

interface FileViewerPlugin {
  readonly manifest: ViewerPluginManifest;
  open(context: OpenViewerContext): Promise<ViewerController>;
}
```

路由顺序、`manifest` 与 `probe()` 登记在双宿主共享的 `@anyfile/viewer-registry`（`viewer/registry/src/groups/*`）；Web 宿主的 `src/lib/viewer-registrations.ts` 由 `pnpm generate:plugins` 根据各插件 `policy.json` 与 `manifest.ts` 自动生成并按 manifest `id` 绑定 `load()`，Agent 宿主通过构建脚本自动扫描各插件 `package.json` 的 `./extract` 与渲染器入口。注册项在 `probe()` 中动态导入 `/probe`，在 `load()` 中动态导入完整插件；没有 probe 时不加载探测代码。`/probe` 不得访问浏览器专属全局（由 `check:repo` 检查）；需要按浏览器能力让路的插件另导出 `/browser-probe`，登记为 `browserProbe`，只由 Web 宿主使用。加载后校验插件 Manifest，且 `id`、`protocolVersion` 必须与注册项一致。

每个插件遵循四层入口边界：

| 入口 | 运行环境 | 职责与红线 |
|---|---|---|
| `./manifest` | Web / Node 共用 | 纯静态元数据声明，零运行时依赖 |
| `./probe`（及可选 `./browser-probe`） | Web / Node 共用（`browser-probe` 仅 Web） | 有界读头识别支持等级；`./probe` 严禁访问浏览器专属全局或初始化重型引擎 |
| `./extract`（可选） | Node（`worker_threads`） | 结构化提取、只读 SQL 或纯像素解码；严禁 DOM / Web Worker |
| `.`（默认入口） | 浏览器 | DOM/Canvas/WebGL 交互查看与 `open()`（可选实现 `captureImage()`），严禁导入 Node API |

浏览器完整插件只有 `open()` 入口；解析与渲染可以在内部拆分，不另建公共 `process()` / `render()` 协议。

## 4. 路由

1. 按 `fileNames`、`extensions` 和通配声明收集候选。
2. 没有工作区时移除 `workspaceAccess: "required"` 的候选。
3. 并行执行候选 probe；没有 probe 的等级为 1。
4. 移除等级 0，按等级降序、显式注册顺序升序稳定排列。
5. 加载选中的插件。初始选择取排序首项，其他候选可由用户手动切换。

Probe 完成顺序不能影响排序。打开失败由宿主展示错误，不自动尝试下一个插件。Web 宿主不主动对未匹配扩展名的专用插件执行探测；Agent 宿主在 `resolveViewerRegistrations()` 中开启 `magicFallback: true`，当文件名仅命中兜底查看器（如 hex）时，对其余带 `probe` 的插件执行一轮有界探测，仅采纳实际读取了字节且返回等级 > 0 的结果，排在前面并标记 `matchedBy: "magic"`。

排序不因用户选择而改变。宿主当前会在同一挂载会话内沿用仍在候选中的手动选择；这不是跨会话持久化协议。

## 5. 支持等级与 Probe

### 5.1 全项目支持等级

```ts
type ViewerSupportLevel = 0 | 1 | 2 | 3 | 4 | 5;
```

| 等级 | 名称 | 含义 |
|---:|---|---|
| 0 | 不支持 | 不能有意义地打开当前文件，移出候选 |
| 1 | 检查 | 可靠展示底层字节、元数据或结构 |
| 2 | 代表性预览 | 缩略图、摘要、扁平结果或代表性子集 |
| 3 | 主要内容 | 主要内容可用，但存在明确的格式能力缺失 |
| 4 | 完整查看 | 在声明范围内覆盖主要内容和常见格式语义 |
| 5 | 领域查看 | 在等级 4 基础上提供理解格式所需的领域导航或交互 |

等级反映真实能力；控件更多或支持缩放不自动提高等级。文件名足以确定能力时可以返回固定等级，子格式或浏览器能力影响支持时才需细化探测。

实现能力与验证状态分开记录。缺少可再分发样例不等于不支持，应在支持矩阵标记待验证并补充证据；底层依赖理论上支持，但项目没有识别和打开路径的格式不能加入 Manifest。

### 5.2 Probe 约束

- 只读取确定等级所必需的有界文件头或文件尾分片（`<= 1 MiB`，严禁整文件读取），不执行完整解析、渲染或重型引擎初始化。
- 不创建 UI、修改 DOM、执行文件主动内容，或发出依赖当前文件内容的网络请求。
- 响应 `signal`，取消时抛出标准 `DOMException(..., "AbortError")`。
- 非取消异常、非整数或超出 `0..5` 的返回值均按等级 0 处理，不影响其他候选。
- `open()` 必须独立校验文件，不能把 probe 当作安全或完整性检查。

## 6. 打开上下文

```ts
interface OpenViewerContext {
  readonly file: File;
  readonly relativePath?: string;
  readonly workspace?: WorkspaceReader;
  readonly container: HTMLElement;
  readonly signal: AbortSignal;
  readonly locale: Locale;
  readonly reportProgress: (progress: ViewerOpenProgress) => void;
  readonly reportPreview?: (result: ViewerPreviewResult) => void;
  readonly reportInteraction?: (interaction: ViewerInteraction) => void;
  readonly openNestedFile?: (request: { readonly file: File; readonly label?: string }) => void;
}

interface ViewerOpenProgress {
  readonly stage: string;
  readonly message?: string;
  readonly loaded?: number;
  readonly total?: number;
}

interface CaptureImageOptions {
  readonly target?: string;
  readonly maxDimension: number;
  readonly signal?: AbortSignal;
}

interface ViewerController {
  dispose(): void | Promise<void>;
  captureImage?(options: CaptureImageOptions): Promise<Blob>;
}
```

- `captureImage` 为可选方法，供 Agent 视觉渲染宿主在 `reportPreview({ outcome: "success" })` 之后输出不含外围工具栏/侧边栏的纯净内容 PNG，并支持按 `target` 切页或切换视图（如 3D 模型的 `top`/`front`/`right`/`iso`）。未实现时由渲染宿主回退至容器节点截图。

- `file` 是标准浏览器 `File`；本地与公开 URL 输入复用同一接口，公开单文件不提供远程工作区。按 I/O 与内存分级策略（第 11 节）选择分片、流式、Object URL 或受限全读；整体读取前必须检查 `file.size` 并抛出 `resource-limit`。
- 文件输入预算约定：常规格式主文件输入上限默认 128 MiB，已有更高上限保持不变。这是产品输入额度，不是实际内存占用保证；关联资源、解压、像素、几何、解析结构及内部缓冲区预算独立管理。
- `relativePath` 是当前文件在授权工作区中的路径，使用 `/`；普通文件选择时可不存在。
- `container` 由宿主拥有。插件创建独立根节点，不修改容器本身或容器外 DOM。
- `signal` 表示整个实例终止，涵盖 opening 和 active 阶段。
- `locale` 来自 `@anyfile/i18n`。所有用户可见文案及无障碍名称均按此生成，不读取 `navigator.language`；缺失翻译回退英语。

`reportProgress()` 只在 `open()` 未完成且未开始清理时调用。`stage` 是稳定诊断标识，不是宿主状态控制指令；用户文案通过本地化 `message` 提供。已知总量时，`loaded` / `total` 单位相同并满足 `0 <= loaded <= total`；未知时两者都省略。

### 产品结果信号

宿主可提供 `reportPreview`，插件通过它报告内容结果，而非初始化完成：

```ts
type ViewerPreviewResult =
  | { outcome: "success"; kind: "static" | "animation" | "video_frame" | "video_playback" | "structure" }
  | { outcome: "failure"; reason: ViewerErrorCode };
```

- 静态/动画信号在内容解码并挂载后报告；`video_frame` 表示已显示首帧，不能代表开始播放；`video_playback` 在实际播放启动后报告。
- active 整体失败可报告稳定错误码，不传消息、文件名、路径、内容或堆栈。初始化 reject 由宿主统一记录失败。
- 这是可选的测量能力，未提供回调不影响查看；未实现结果信号的插件只计初始化，不推断成功。宿主负责去重，取消后忽略旧实例信号。
- **约束**：插件一旦读取 `reportPreview`，成功路径必须在内容就绪后恰好报告一次 `success`；同一实例的成功信号只报告一次，`video_playback` 只能在 `success` 的 `video_frame`/`static` 之后追加，不能替代首个成功信号。未实现内容结果的插件不读取该回调（`OpenViewerContext.reportPreview` 可选），宿主视为“只计初始化”。
- Hex 初始化完成单列兜底，不计目标预览成功；样例来源由宿主显式指定，不能通过文件名判断。
- 当前覆盖与统计口径见[产品测量](product-measurement.md)。

### 用户主动操作信号

`reportInteraction` 可选回调接收 `{ kind: "animation_control", action: "play" | "pause" | "previous_frame" | "next_frame" | "speed_change" }`。仅由用户实际点击控件触发，自动播放、后台暂停、reduced-motion 和计时器不能调用。不得携带文件内容、帧序号或文件名。宿主在成功预览后按每次打开、每种 action 去重，取消和后台整体失败后忽略。

## 7. 关联文件

```ts
interface WorkspaceReader {
  open(path: string, options?: { signal?: AbortSignal }): Promise<File | null>;
  list(directory?: string, options?: { signal?: AbortSignal }): AsyncIterable<WorkspaceEntry>;
}

interface WorkspaceEntry {
  readonly name: string;
  readonly relativePath: string;
  readonly kind: "file" | "directory";
}
```

宿主不向插件暴露原始目录 handle。[工作区实现](../src/lib/workspace-reader.ts) 提供两种只读来源：授权目录以当前文件所在目录为根；多选文件可形成扁平内存工作区，没有子目录访问，文件名冲突时不建立该工作区。

- 路径使用 `/`，禁止绝对路径、反斜杠、空路径段、`.` 和 `..`，不允许向父目录访问。
- `open()` 不接受空路径；目标不存在或类型不匹配返回 `null`。
- `list()` 默认列根目录，空字符串合法；目录不存在时迭代为空，返回路径相对于 reader 根。
- 权限或读取错误抛出异常；读取和列举传递当前 `signal`。
- `none` 表示插件不需要关联文件；`optional` 必须能提供单文件降级；`required` 没有工作区时不进入 probe 或 `open()`。

## 8. 生命周期与错误

`open()` 完成时必须已建立基础 UI、初始化继续运行与清理所需的资源，并返回可安全销毁的控制器。不要求大文件全部解析完成，可以展示初始内容、内部加载状态或交互入口。

`open()` 不得等待密码、字体替换或子资源选择等用户操作。先建立 UI 并返回控制器，再由 active 阶段处理交互与后续加载。宿主打开遮罩只覆盖初始化阶段，不根据特殊 `stage` 揭开。

| 情况 | 处理方式 |
|---|---|
| `open()` 初始化失败 | 插件先清理部分资源，再 reject；宿主显示统一错误 |
| opening 或 active 被宿主取消 | 停止任务；取消不显示为错误，控制器存在时执行 `dispose()` |
| active 后台整体失败 | 插件在根节点内显示完整错误状态，控制器仍可销毁 |
| active 局部失败 | 在受影响内容附近显示，其他内容继续使用 |
| 用户取消插件内交互 | 插件保持 active，回到可重试、降级或稳定停止状态 |

切换实例时，宿主先 abort，等待旧打开操作结束并销毁控制器，再清空容器、打开新实例。每次 `open()` 的可变状态必须独立；`dispose()` 幂等且不报错。失败、取消和销毁都必须释放 DOM、监听器、定时器、Object URL、Worker、媒体及 GPU 资源，之后不得更新 DOM 或报告进度。

取消使用标准 `AbortError`，其他初始化错误使用 `ViewerError(code, message, { cause })`：

| code | 含义 |
|---|---|
| `invalid-file` | 内容损坏或不是所声明的格式 |
| `missing-related-file` | 缺少必要关联资源 |
| `unsupported-environment` | 浏览器缺少必要能力（如无 Canvas、无 `DecompressionStream`） |
| `runtime-unavailable` | 运行时资产（Worker / WASM / 在线脚本）拉取或初始化失败，与浏览器能力无关 |
| `resource-limit` | 超出可安全处理的资源上限 |
| `open-failed` | 其他初始化失败；未知错误归入此类 |

用户错误消息按 locale 生成，不包含文件内容、敏感路径或解析器堆栈。协议校验诊断保持稳定英文，不能直接作为用户文案。

## 9. 隐私、依赖与版本

- 不上传文件内容、文件名、本地路径或解析结果，不执行文件中的脚本或宏。
- 关联内容只读取 `file` 和工作区允许的资源；主动内容处理见[渲染规范](viewer-rendering-guidelines.md)。
- 公共脚本、WASM、字体等可以按[加载部署约定](viewer-loading-and-deployment.md)从锁定的受控来源加载；这些请求不得依赖用户文件内容。
- `@anyfile/viewer-protocol` 只维护协议、校验、错误及 i18n 辅助导出，不引入 UI 或 renderer 依赖。
- 共享 IO/取消辅助也在 `@anyfile/viewer-protocol`：`abortError()` 生成标准 `AbortError`，`readBlob(blob, signal)` 流式拼合并拷贝为连续 `Uint8Array`（峰值约 2× 内存），仅用于有界输入（`<= 1 MiB` probe 分片或第 11 节缓冲红线内的全读）；调用方必须先校验大小并抛出 `resource-limit`。插件不要再各自实现这两者。
- 当前只维护 v2，不预建多版本兼容层。接口改变时同步修改宿主、所有调用方和测试；不兼容版本必须拒绝加载。

## 10. Agent 提取契约（`./extract`）

具备结构化文本、表格、树形数据、只读 SQL 或纯像素解码能力的插件可在 `package.json` 的 `exports["./extract"]` 暴露 `StructuredExtractor`，在 Node `worker_threads` 中由 `@anyfile/agent` 执行：

```ts
interface BinarySource {
  readonly name: string;
  readonly size: number;
  readonly filePath?: string;
  read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array>;
  readSync(offset: number, target: Uint8Array): number;
  mountEmscripten?(FS: EmscriptenFS, mountDir: string): { readonly filePath: string; unmount(): void };
}

interface ExtractContext {
  readonly source: BinarySource;
  readonly file: File;
  readonly vendor: VendorAssets;
  readonly workspace?: WorkspaceReader;
  readonly relativePath?: string;
  readonly signal: AbortSignal;
}

interface ExtractorSession {
  inspect(signal: AbortSignal): Promise<InspectPayload>;
  read(params: ReadParams, signal: AbortSignal): Promise<ReadResult>;
  query?(params: QueryParams, signal: AbortSignal): Promise<ReadResult>;
  renderImage?(params: { readonly target?: string; readonly maxDimension: number }, signal: AbortSignal): Promise<RgbaImage>;
  openEntry?(params: { readonly entry: string; readonly maxBytes: number }, signal: AbortSignal): Promise<ExtractedEntryFile>;
  dispose(): void | Promise<void>;
}

interface StructuredExtractor {
  inspect(context: ExtractContext): Promise<InspectPayload>;
  read(context: ExtractContext, params: ReadParams): Promise<ReadResult>;
  query?(context: ExtractContext, params: QueryParams): Promise<ReadResult>;
  renderImage?(context: ExtractContext, params: { target?: string; maxDimension: number }): Promise<RgbaImage>;
  openEntry?(context: ExtractContext, params: { entry: string; maxBytes: number }): Promise<ExtractedEntryFile>;
  openSession?(context: ExtractContext): Promise<ExtractorSession>;
}
```

- **会话级复用（`openSession`）**：重型解析器（WASM、ZIP、Office、PDF、CAD、PST 等）可通过 `@anyfile/viewer-protocol` 的 `createSessionExtractor()` 实现可选 `openSession()`，由 Agent Worker 侧有界 LRU 缓存（按 `pluginId` + 路径 + 大小 + `mtimeMs` + `entryChain` 键控，上限 8 项、60 秒空闲 TTL、在途引用计数保护）与 `searchExtractor` 复用同一已解析句柄，避免跨目标检索与连续 MCP 调用重复全量解析；`dispose()` 须幂等。

- **I/O 与 XML**：不强制统一使用单一 I/O 接口，按第 11 节分级策略选用 `context.file`（惰性 `file.slice()` 或缓冲红线内小文件）或 `context.source`（`read()`、`readSync()`、`mountEmscripten()`、`filePath`）；`BinarySource` 当前仅由 Agent 宿主提供。XML 解析统一通过 `@anyfile/runtime-assets` 提供的 `"browser"` / `"node"` 条件导出只读 DOM 接口，不直接访问全局 `DOMParser`。
- **目标与游标**：`inspect()` 返回元数据与 `targets` 索引；`target` 与 `cursor` 均为插件定义的不透明键。分页与裁剪复用 `@anyfile/viewer-protocol` 中的 `renderMarkdownTablePage`、`paginateLines`、`paginateText`、`readPagedTextDocument`、`parsePageTarget`、`markdownDocumentHeader` 与 `downscaleRgba`。
- **预算与只读安全**：`inspect` ≤ 8 KiB；`read` / `query` 默认 48 KiB，硬上限 256 KiB；`render` 最大边长默认 `1600px`，硬上限 `4096px`。原始二进制字段折叠为 `<binary N bytes>`；`query` 必须强制只读（SQLite `readOnly: true`、DuckDB `READ_ONLY` 并禁用外部文件与网络）。
- **错误码**：使用 `AgentError(code, message)`，标准 `AgentErrorCode` 包括 `invalid-argument`、`invalid-file`、`encrypted-file`、`missing-related-file`、`target-not-found`、`unsupported-capability`、`runtime-unavailable`、`resource-limit`、`timeout`、`access-denied`；诊断信息为稳定英文，不泄露文件内容或堆栈。

## 11. I/O 与内存分级策略

核心原则：**不通过把大文件格式硬砍到 16 MiB 并报错拒读来规避内存问题**（这会直接降低产品能力）。按格式天然体积与解析方式分情况处理：

| 情况 / 层级 | 适用范围 | 策略与约束 |
|---|---|---|
| **天然小体积格式（缓冲全读）** | 现实中极少超过十几 MiB 的格式（如配置、种子、日历/联系人、小型元数据） | 可直接设置合理的小上限（如 `<= 16–32 MiB`）做缓冲全读；读取前必须检查 `size > MAX` 并抛 `resource-limit`（Web 抛 `ViewerError`，Agent 抛 `AgentError`） |
| **大文件格式——优先随机分片读** | 索引型、容器型或二进制格式（ZIP/Office/PDF/SQLite/PST/图像元数据/WASM 引擎等） | 使用惰性 `file.slice()` 或 `source.read(offset, length)` / `readSync()` / `filePath`。Agent `./extract` 允许复用基于 `file.slice()` 的现有 Web 解析器（Node `openAsBlob` 惰性读盘）；Agent 专用读取用 `context.source`，原生引擎（如 `node:sqlite`）用 `filePath`，WASM / Emscripten 用 `readSync()` 或 `mountEmscripten()` |
| **大文件格式——优先分块流式读** | 顺序文本、行式、记录型或大 JSON/XML/网格格式（IFC/STEP、日志、CSV、HAR、DXF、OBJ 等） | 通过 `context.source.read()` 或 `file.stream()` 按 `256–512 KiB` 分块读取，配合 `TextDecoder({ stream: true })` 增量解码；复杂解析迁入 Worker，并对单条记录与输出集合设上限 |
| **暂无法流式化的大文件格式（受限全读）** | 现实中常超过 16–32 MiB、但当前受限于第三方全量解析器或格式结构暂无法流式化的格式 | **保留合理的大文件输入上限（如 128–256 MiB），不要为迎合 16 MiB 红线而砍小能力**；读取前仍须检查 `size > MAX` 防止无界读取（避免 512 MiB+ 盲读崩溃），必要时可在宿主/Worker 侧适当加大内存预算（如调整 `maxOldGenerationSizeMb`），并将流式化/Worker 重构列入 `ROADMAP.md` |

- `readBlob()` 会缓存分块并拷贝为连续 `Uint8Array`（峰值约 2× 内存），调用前必须先校验 `blob.size` 并抛出 `resource-limit`。
- **Web `probe()` 分片规则**：`probe()` 仅允许读取有界文件头或文件尾分片（`<= 1 MiB`），严禁整文件读取。
- **合规守卫（512 MiB）**：`assertExtractorCompliance()` 中的 512 MiB 超大文件守卫只防止“无大小校验的盲目整文件读取”，**不要求把插件上限砍到 16/32 MiB**——只要在读前校验上限（如 128/256 MiB）或通过分片/流式读取保持单次读取有界即可通过。

## 12. 验证入口

- [协议契约测试](../src/lib/viewer-protocol.test.ts)：Manifest、注册唯一性、匹配、probe 等级、稳定排序和取消；`src/lib/viewer-routing/` 按领域覆盖生产路由与 `./probe` 接线；[i18n 测试](../src/i18n/i18n.test.ts)检查已注册名称与文案边界。
- [工作区测试](../src/lib/workspace-reader.test.ts)：路径限制、目录与多文件读取。
- [共享测试工具](../viewer/testing/src/index.ts)：容器、进度、延迟、跟踪读取辅助以及 `assertExtractorCompliance()`（校验 `./extract` 的 `inspect`/`read`/`query`/`renderImage`、分页终止、字节上限、取消、错误码与零网络请求）。
- 新增或修改插件需验证成功打开、损坏与超限输入、opening/active 取消、重复销毁及销毁后无副作用；导出 `./extract` 的插件还须提供 `// @vitest-environment node` 合规测试。真实渲染和布局验收见[渲染规范](viewer-rendering-guidelines.md)。

测试工具不是自动合规认证；mock renderer 的测试不能替代真实格式和浏览器验证。

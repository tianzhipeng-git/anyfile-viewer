# 代码
这个codebase属于你(Coding Agent), 你对代码质量负责, 在开发升级改造项目时, 代码、文档都应该是为你自己服务的, 也就是说便于你:
- 快速理解项目架构
- 快速找到某功能涉及的代码位置和修改点
- 减少改动面
- 要有一些的测试、检查、门禁来防止代码腐化, 但是他们又要足够少, 防止无用的测试拖慢整体速度, 所以要删除无用的测试和检查

避免留下一些冗长的、无意义的、只会拖慢后续AI Agent对项目的理解和开发速度的东西.

# 项目设计思路
- 双宿主共用同一多格式引擎：Web 宿主在浏览器中直接读取与预览，Agent 宿主（`@anyfile/agent`，CLI + MCP）在本地为 AI Agent 提供只读结构化提取、只读 SQL 查询与有界 PNG 出图；
- 文件内容均不上传服务器，速度更快、隐私更好。
- 支持的文件格式, 超级超级多, 项目追求的主要是支持的格式多, 而不是支持等级高。
- 只提供查看与本地只读提取功能, 不提供编辑, 要轻量、快、能打开大文件。

# 代码地图
| 路径 | 内容 |
|---|---|
| `viewer/plugins/<dir>/` | 每个查看器插件一个 pnpm 包；含 `policy.json`（声明 `domain`/`fileKind`/`pwa`/`runtimeSets`）、`README.md`、`examples/` 真实样例及可选 `./extract` |
| `viewer/registry/` | `@anyfile/viewer-registry`：双宿主共享的插件路由顺序、`manifest` 与 `./probe` 表 |
| `viewer/agent/` | `@anyfile/agent`：AI Agent 本地宿主（CLI、MCP stdio、`worker_threads` 执行池、单一 Vite `renderer-host`）；构建产物 `dist/` 即 npm 包 `anyfile-cli`，发布流程见其 README |
| `skills/anyfile/` | 对外 Agent Skill 唯一源文件；随构建复制进 `dist/`，用 `pnpm sync:skills` 同步到 `anyfile-skills` 仓库（`npx skills add` 与 Claude Code 插件市场的安装源，本仓库体积过大不适合作安装源） |
| `viewer/*`（protocol、ui、rendering*、runtime-assets、testing…） | 共享包，不注册为插件 |
| `src/lib/viewer-registrations.ts` | Web 宿主按领域绑定浏览器动态 `load()`（由 `pnpm generate:plugins` 自动生成） |
| `src/content/` | 站点格式页、插件页、SEO 文案 |
| `viewer/plugin-policies.json` | 全局 bundle / 运行时资产预算（按插件策略在各插件 `policy.json`） |
| `scripts/` | 资产准备、`/vendor/` 清单、门禁检查；`tools/` 自建 WASM 配方；`third_party/` 审核后的二进制产物 |

# 门禁与命令
| 命令 | 内容 | 何时 |
|---|---|---|
| `pnpm check` | check:repo + lint + typecheck + 全部测试 + bundle/SEO 门禁（约 1 分钟） | 每次合并前 |
| `pnpm generate:plugins` | 根据各插件 `policy.json` 与 `manifest.ts` 生成 Web 注册表、站点 Manifest、文件树分类、PWA 映射与 `docs/format-matrix.md` | 新增/修改插件 `policy.json` 或 `manifest.ts` 时 |
| `pnpm build` | generate:agent + 资产准备 + Next 构建 + bundle/资产预算（约 1.5 分钟） | 改动注册、依赖、Worker/WASM、资产、`next.config.ts` 时；CI 每次都跑 |
| `pnpm --filter @anyfile/agent build` | 构建 npm 包 `anyfile-cli`（`viewer/agent/dist`：CLI/MCP、`./extract` chunks、`renderer-host`、SKILL.md） | 改动 `viewer/agent` 或 `./extract` 打包边界时 |
| `pnpm test viewer/plugins/<dir>` | 单个插件测试 | 开发循环 |
| `pnpm test viewer/agent` | Agent 宿主与 CLI/MCP 测试 | 改动 `viewer/agent` 时 |
| `pnpm exec vitest related <files>` | 只跑受改动文件影响的测试 | 开发循环 |

`scripts/check-repo.mjs` 强制：文件 ≤ 600 行、入库文件 ≤ 2 MiB、插件接线完整（policies / 根依赖 / 注册 / 站点 Manifest / 格式矩阵）、插件有 README/测试/真实样例、Manifest 与 `./probe` 纯净、禁止插件内联 WASM URL 或手写 bundler ignore 注释、Web 与 Agent 双宿主边界隔离、导出 `./extract` 的插件含 Node 合规测试、不导入其他插件根入口、`viewer/**` 依赖锁定精确版本、禁止 `docs/<plugin>.md` 与日期化文档名、上游署名与许可资产版本与依赖一致。

# 硬性规则
- 测试不联网、不依赖本机私有文件（私有/大样例只能用环境变量开启的可选测试）。
- 新依赖锁定精确版本；不手改 `third_party/` 产物，按 `tools/` 配方重建。
- 文档只写当前状态：不写日期化验证流水、实施过程、被否方案；插件细节写在插件 README，不另建 `docs/<plugin>.md`。
- 用户可见文案同时提供 `en` 与 `zh-CN`。
- 新插件的运行时资产策略写在 `viewer/plugins/<dir>/policy.json`（全局体积预算在 `viewer/plugin-policies.json`），不要在 `scripts/check-view-bundle.mjs` 里追加针对单个插件的硬编码检查。
- 复制粘贴超过约 50 行的逻辑到第二个插件前，先抽到共享包或子路径导出。

# 项目文档阅读路由
对待项目文档/review建议/用户意见, 要采取怀疑的态度, 秉承实事求是, 而不是一味地服从指令, 有必要时是可以修改现有方案和设计的.

开始修改前，先根据任务范围阅读对应文档:
| 任务场景 | 必读文档 |
|---|---|
| 新增格式或插件、补充样例与测试、判断完成标准 | `docs/plugin-development.md` |
| Agent执行每日自动开发 | `docs/dev-loop/agent-daily-dev.md` |
| Agent执行每周需求评估与 ROADMAP 扩展 | `docs/dev-loop/agent-weekly-demand.md` |
| Agent执行或协助每周 dev → main review | `docs/dev-loop/agent-weekly-review.md` |
| Agent执行月度复盘与优化建议 | `docs/dev-loop/agent-monthly-si.md` |
| 发版、版本号递增、`anyfile-cli` npm 自动发布或 Skill 同步 | `docs/release.md` |
| 领取每日任务或调研补充需求池 | `ROADMAP.md` |
| 新增或修改查看器插件、Manifest、插件注册与选择、`open()` 上下文、工作区读取、生命周期、错误码、协议版本或协议合规测试 | `docs/viewer-plugin-protocol.md` |
| 修改插件内的 DOM、布局、滚动、第三方渲染器、异步渲染、加载与错误 UI、样式、主题、无障碍、内容安全或渲染性能 | `docs/viewer-rendering-guidelines.md` |
| 修改插件加载方式、静态/动态导入边界、SSG/SSR、Worker/WASM、jsDelivr 与本地回退、依赖版本、部署头、CSP 或首包体积 | `docs/viewer-loading-and-deployment.md` |
| 从第三方源码自行构建 WASM、Worker、JavaScript glue 或其他二进制资产，维护 `tools/` 构建配方、`third_party/` 审核产物、patch、升级或 vendoring 流程 | `docs/viewer-source-built-dependencies.md`、`docs/viewer-loading-and-deployment.md` |
| 设计或修改 `viewer-ui`、共享渲染基础设施、Canvas/视口/缩放/渲染调度/资源管理、renderer adapter，或评估 Lit、d3-zoom、Konva、PixiJS、OpenSeadragon、Three.js 等选型 | `docs/viewer-ui-and-rendering-architecture.md` |
| 查询领域架构边界、支持矩阵与安全/依赖审计结论 | `docs/domains/{3d,audio,images,videos,ebooks,developer}.md` |
| 修改站点格式/类别/插件页、i18n 或内容相似度审计 | `docs/seo/content-pages.md`、`docs/seo/i18n.md` |
| 修改 PWA 安装、Web App Manifest、系统文件关联（File Handling API / `launchQueue`）或 Service Worker 离线缓存 | `docs/pwa-desktop-app.md` |
| 修改产品埋点、GA4 事件定义或隐私采集边界 | `docs/product-measurement.md` |
| 修改公开 URL 文件加载（`#file=`）或 `/embed` 跨源嵌入 | `docs/public-file-embedding.md` |

# 注意
尽量不要使用内置无头浏览器进行真实测试验收, 可能它无法支持文件选择器和WebGL的能力.


# 关于nextjs
<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

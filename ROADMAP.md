# 需求池

每行一个需求：`- [状态] 难度 | 需求 | 备注`。越靠上优先级越高。

- 状态：`[ ]` 待做，`[x]` 已合并到 dev，`[!]` 受阻（备注写原因）。
- 难度：`低`（一天内、无新运行时）、`中`（新解析器或较多 UI）、`高`（自建 WASM、大型依赖或跨多个插件）。
- 备注：可选，一句话。来源证据、受阻原因、完成提交写在这里，不另建文档。

流程规则见：
- 每日开发：`docs/dev-loop/agent-daily-dev.md`
- 每周需求评估：`docs/dev-loop/agent-weekly-demand.md`
- 每周 review：`docs/dev-loop/agent-weekly-review.md`

## 需求
- [ ] 低 | 抽取 `@anyfile/viewer-rendering/node-image` 共享 Node 侧栅格解码与像素预算辅助 | 统一 `comic-book`、`jupyter-notebook`、`ora-krita`、`pixelmator-pxd` 重复的 PNG/JPEG/(可选 WebP) 嗅探、尺寸预检、像素上限与 `downscaleRgba` 逻辑，消除 4 处重复实现
- [ ] 低 | 拆分 `viewer/agent/src/worker.ts` 并将多候选回退路由下沉至 Worker 内部 | `worker.ts` 已达 573 行（逼近 600 行门禁），拆分为 `worker-routing.ts`、`worker-vendor.ts` 与轻量分发器，并减少 `agent-core.ts` 跨 IPC 多次 `withCandidateFallback` 往返
- [ ] 低 | 抽取 `@anyfile/viewer-rendering/colormap` 零依赖标量色表与拉伸辅助 | 统一 `scientific-data`（`heatmap-render.ts`）、`point-cloud`（`colormap.ts`）与 `fits`（`image.ts`）的调色板及线性/百分位拉伸逻辑，输出 RGBA8 或 Float32 RGB
- [ ] 中 | 抽取 `@anyfile/viewer-zip` 共享 ZIP 容器层并移除跨插件 `@anyfile/archive-metadata-viewer/*` 子路径导入 | 收口 11+ 插件对 `archive-metadata-viewer` 的跨插件子路径依赖、9+ 插件重复的 EOCD 尾扫描与 `@zip.js/zip.js` 封装、`word`/`opendocument` 重复的 `openEntry` 路径解析，以及有界防炸弹解压与 `blobToBinarySource` 辅助
- [ ] 中 | 为 `StructuredExtractor` 增加按文件/会话级解析缓存（`openSession` 或 Worker 侧有界 LRU） | 避免 `searchExtractor` 跨目标检索与连续 MCP 调用对同一重型 WASM/ZIP/Office/CAD 文件重复全量解析，显著提速并消除 CI 超时风险
- [ ] 中 | 抽取共享 `./extract` 与 Inspector 插件工厂并在 `scripts/check-repo.mjs` 增加 `reportPreview` 门禁 | 在 `@anyfile/viewer-protocol` 抽取 `mapExtractorError` 与目标过滤分页辅助、在 `@anyfile/viewer-ui` 提供自动上报 `reportPreview` 的 `createInspectorViewer`，消除 34 处重复 `mapError` 与 27/76 插件漏报 `unmeasured` 问题
- [ ] 中 | 推进 Manifest 驱动的插件接线与能力代码生成 | 将领域/图标/PWA 元数据收口至插件 `manifest.ts` 或 `policy.json`，扩展构建期 codegen 生成 Web 注册表、PWA 映射与更完整的 Agent `anyfile formats` 能力清单（含 `./extract`/`sql`/`renderImage`），将单插件接线从 ~10 文件降至 ~3 文件
- [ ] 低 | 复验并修复 GoPro `.360` 超过 1 GB 大文件播放侧 `preview_error` | 大文件 `moov` 稀疏探测已修复，需使用真实 >1 GB GoPro `.360` 样例复验并排查播放阶段的 `preview_error`
- [ ] 中 | 新增商业智能报表查看器与 `./extract`（`.pbix` / `.pbit` / `.twb` / `.twbx`） | Power BI（macOS 无原生客户端）与 Tableau 属重型桌面软件且含企业机密指标严禁上传，支持本地检视数据模型、计算字段与页面结构
- [ ] 中 | 新增 Windows 元文件矢量查看器（`.wmf` / `.emf`） | `docs/domains/images.md` 候选；遗留 Office 与 CAD 导出高频矢量格式，macOS/Linux 与浏览器原生无法打开（`open emf on mac` 搜索痛点强）
- [ ] 中 | 新增性能剖析查看器（`.cpuprofile` / `.heapsnapshot` / `.pprof`） | `docs/domains/developer.md` 候选；纯本地展示热点与内存摘要，线上性能诊断数据敏感不愿上传
- [ ] 中 | 新增 Apache ORC 列式数据查看器与 `./extract`（`.orc`） | Hive/Spark/Trino 数据湖高频二进制列式导出格式，与已支持的 Parquet/Arrow 互补；生产数据隐私敏感且无 Java/PyArrow 时 Agent 无法直接解析
- [ ] 中 | 新增临床生理信号波形查看器与 `./extract`（`.edf` / `.bdf`） | 睡眠监测与临床 EEG/ECG 通用二进制格式，患者健康数据高度隐私敏感严禁上传，常规依赖 EDFbrowser/MATLAB
- [ ] 中 | 新增邮件查看器（`.eml` / `.msg`） | 解析 RFC 5322 MIME 与 Outlook CFBF `.msg`，展示安全清理正文与附件清单；无 Outlook 打开 `.msg` 搜索痛点极强，邮件高度隐私敏感不愿上传
- [ ] 中 | 新增 Microsoft Access 数据库查看器（`.mdb` / `.accdb`） | `open mdb/accdb online` 与 macOS 查看 Access 搜索痛点极强（Mac/Linux 无原生软件，数据库高度机密）；支持表结构与分页数据查看
- [ ] 中 | 新增 JPEG 2000 图像支持（`.jp2` / `.j2k` / `.jpx`） | 标准 JP2 图像当前降级为 hex viewer；GIS、医学影像与档案数字化高频使用，非 Safari 浏览器原生不支持
- [ ] 中 | 新增网络抓包查看器（`.pcap` / `.pcapng`） | 解析包头与常见 TCP/UDP/DNS/HTTP 摘要、筛选与载荷检查；排查问题常需安装 Wireshark，流量数据极度敏感不愿上传
- [ ] 中 | 新增地理轨迹与矢量数据查看器（`.geojson` / `.gpx` / `.kml` / `.shp`） | 纯本地 2D 坐标投影与属性表展示（不请求在线地图瓦片）；替代 QGIS / Google Earth，符合地理数据免上传场景
- [ ] 中 | 新增 R 数据集查看器（`.rds` / `.rdata` / `.rda`） | 补齐统计数据格式缺口（已有 SPSS/Stata/SAS）；`open rds/rdata without R` 搜索需求高、科研/临床数据涉密，Agent 无法直接解析 R XDR/SEXP 二进制树
- [ ] 中 | 新增 Windows 事件日志查看器（`.evtx`） | macOS/Linux 无原生查看工具且安全审计日志严禁上传；专有 BinXML 分块格式无法被 Agent 直接读取，适合结构化提取与事件筛选
- [ ] 中 | 新增 Apache Avro 数据查看器（`.avro`） | 大数据/Kafka/数据仓库高频二进制导出格式，与 Parquet/Arrow 互补；本地常需 Java/Spark 工具且生产数据不便上传
- [ ] 中 | 新增 ONNX 神经网络模型查看器（`.onnx`） | 扩展 `ml-weights` 覆盖跨框架模型标准，免安装 Python/Netron 即可查看网络拓扑、opset、输入输出张量与参数统计（涉密模型免上传）
- [ ] 中 | 新增 GIMP 原生图像查看器（`.xcf`） | `docs/domains/images.md` 已记录；`open xcf without gimp` 搜索需求高，补齐与 PSD/Krita/PXD 对齐的图层图像覆盖
- [ ] 中 | 新增 PCB 制造 Gerber 与钻孔查看器及 `./extract`（`.gbr` / `.gtl` / `.gbl` / `.gts` / `.gbs` / `.gto` / `.gbo` / `.drl`） | Web 与 Agent 双端高价值；`gerber viewer online` 搜索需求强，商业电路板设计高度涉密不愿上传云端，常规依赖 KiCad/Altium/CAM350 等重型 EDA 软件，支持本地检视各铜层/丝印/钻孔摘要与渲染预览
- [ ] 高 | 新增 Microsoft OneNote 笔记查看器及 `./extract`（`.one` / `.onepkg`） | Web 与 Agent 双端高价值；MS-ONESTORE/MS-ONE 修订存储结构复杂，可优先落地元数据与纯文本提取；macOS/Linux 用户 `open .one file without onenote` 搜索需求强，笔记高度私密不愿上传
- [ ] 中 | 新增机器人与具身智能录包查看器及 `./extract`（`.mcap` / `.bag`） | Agent 与机器人工程高价值；ROS 1 `.bag` 与 ROS 2/Foxglove `.mcap` 为标准二进制遥测录包，常规依赖重型 ROS/Foxglove 环境且采集数据涉密不便上传，支持本地检视 Topic/Schema 与消息抽样
- [ ] 中 | 新增操作系统安装包只读检视器及 `./extract`（`.msi` / `.deb` / `.rpm`） | Agent 供应链审计与跨平台高频需求；在 macOS/Linux/Windows 跨平台检视安装包元数据、文件清单与安装脚本无需执行不可信安装程序，避免安全风险且 Agent 无法直接读取二进制包头与数据库流
- [ ] 高 | 新增 Rhino 3D 模型查看器及 `./extract`（`.3dm`） | 工业设计与建筑高频痛点；`open 3dm file without rhino` 搜索需求高，Rhinoceros 为昂贵商业桌面软件且设计模型属核心商业机密严禁上传云端，补齐 CAD/3D 覆盖
- [ ] 高 | 新增汽车与测试测量 ASAM MDF4 波形查看器及 `./extract`（`.mf4` / `.mdf`） | 汽车电子与嵌入式高频二进制格式；依赖昂贵桌面套件（Vector CANoe/CANalyzer）且路测 CAN/ECU 数据严格保密，分块压缩二进制结构无法被 AI Agent 用短脚本解析
- [ ] 高 | 实现本地分屏文件对比（Side-by-Side Diff） | 法务/财务/研发/设计师高频需免上传对比两份敏感文件（PDF/DOCX 文档、表格、图片/PSD 卷帘与像素差值、代码/JSON）；跨插件复用现有渲染器，打造强差异化平台能力
- [ ] 中 | 在 `@anyfile/runtime-assets` 新增 `createSerializedWorkerClient` 并渐进迁移插件 Worker | 与 `runWorkerTask` 配套覆盖一次性与常驻串行队列 Worker，优先迁移 `mesh-3d` 与 Librevenge 系插件，统一错误/中止/超时与生命周期管理
- [ ] 中 | 抽取 Librevenge / Emscripten SVG-Paged 共享插件工厂并迁移 `publisher`/`coreldraw`/`visio` | 提供 `createSvgEngineWorker`、`createSvgEngineViewer`、`createSvgEngineExtractor` 共享工厂，收口三者重复的 Emscripten Worker、分页画布壳层与 `./extract` 样板
- [ ] 中 | 建设可组合 2D Canvas / 科学查看器壳层与共享像素辅助（`@anyfile/viewer-ui` + `@anyfile/viewer-rendering`） | 提供统一主题工具栏、状态栏、可折叠元数据抽屉、缩放/适应与 `captureImage()` 钩子的 `CanvasViewerShell`，抽取 `toneMapRgba32f`/`applyChannelMode` 共享像素辅助，并在 `check:repo` 增加未知 `--viewer-*` CSS 变量检查
- [ ] 中 | 抽取 dji-osmo / gopro-max / insta360 的双轨播放与全景渲染到共享包 | DJI 与 GoPro playback 约 375 行仅 64 行不同；需人工浏览器验收三种相机样例
- [ ] 高 | 重新设计 samples 管理与展示 | 统一当前分散在格式页与 `/view` 左栏的示例文件管理与展示方式
- [ ] 中 | 重构 `cad-2d`（`.dxf`）Worker 内解析为分块流式实体扫描 | DXF 字节解码已迁入 Worker，但仍整文件解码为大字符串后交 `dxf-parser` 全量建树（128 MiB）；改为 Worker 内按块流式扫描 DXF 组码与图元，降低峰值内存
- [ ] 中 | 重构 `print-3d`（`.amf` / `.3mf`）XML 解析为 Worker 流式解析 | 当前 `.amf` 与 `.3mf` 内 XML 条目在主线程全量 `DOMParser` 建树（128 MiB）；迁入 Worker 并改为流式 SAX/分块解析顶点与三角形，降低内存放大
- [ ] 中 | 重构 `har`（Web 与 Agent）为流式/分块条目索引与按需正文读取 | 当前整文件读取后全量 `JSON.parse`（128 MiB），大抓包在 Web 与 Agent 512 MiB Worker 易 OOM；改为流式扫描 `log.entries` 建轻量偏移索引，按需分片读取单条请求/响应正文
- [ ] 中 | 重构 `dev-source-map`（Web 与 Agent）为流式/分块索引与按需 `sourcesContent`/VLQ 解码 | 当前整文件 `JSON.parse` 并一次性解码全部 VLQ 映射（128 MiB）；改为流式提取 `sources`/`names` 与按需解码目标行段/源文件内容，避免 512 MiB Worker OOM

## 待处理建议
在每日开发 Agent的执行过程中发现的问题, 更新在这个下方, 每周会经过评估和确认后加入需求池.

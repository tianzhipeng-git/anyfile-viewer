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
- [ ] 中 | 修复 Agent `--entry` 递归路由（`resolveEntryChain`）仅按扩展名候选匹配导致内嵌附件读取失败的问题 | 提取出的内嵌文件（如 `invoice.xml`、`checklist.txt`）命中仅凭扩展名匹配的插件（`excel-workbook`/`ace-code-text`）后直接失败或报 `unsupported-capability`；应在候选失败后回退其他候选或按内容 probe 重新路由，并补齐 `mbox`/`iso`/`pdf` 的 `--entry` 链路单测
- [ ] 中 | 为分层设计插件 `ora-krita`（`.ora`/`.kra`）与 `pixelmator-pxd`（`.pxd`）补齐 `./extract` 与 Node 侧 `renderImage` | 补齐图层树/画布元数据提取与免浏览器合图预览，与 `photoshop-document` 能力对齐
- [ ] 中 | 为 `mesh-3d`（`viewer/plugins/mesh-3d`）补齐 glTF/GLB 的 Draco、Meshopt 与 KTX2 压缩扩展支持 | `docs/domains/3d.md` 与 `viewer/plugins/mesh-3d/README.md` 列为缺口，现代 glTF/GLB 普遍启用压缩
- [ ] 中 | 为 `point-cloud`（`viewer/plugins/point-cloud`）补齐二进制 PCD（`binary` / `binary_compressed`）与颜色/强度属性着色 | `docs/domains/3d.md` 与 `viewer/plugins/point-cloud/README.md` 列为缺口，ROS/LiDAR 场景绝大多数 `.pcd` 为二进制格式
- [ ] 中 | 为 `dicom`（`viewer/plugins/dicom`）补齐 RLE 与常见 JPEG 压缩传输语法的像素解码 | `docs/domains/images.md` 与 `viewer/plugins/dicom/README.md` 记录压缩传输语法当前仅展示元数据，临床导出 DICOM 普遍启用压缩
- [ ] 中 | 为 `sqlite-database`（`viewer/plugins/sqlite`）与 `duckdb-data`（`viewer/plugins/duckdb`）Web 端增加只读 SQL 查询控制台 | 两者 README 均记录 Web 端仅支持内置分页，不支持自定义只读 SQL 查询
- [ ] 中 | `archive-metadata-viewer` 补齐 `.7z` 归档目录查看与 `--entry` 子项读取 | macOS 与浏览器原生打不开 `.7z`，搜索需求高；同步在 `viewer/plugins/archive/src/extract.ts` 接入 `openEntry` 完善 Agent 读取能力
- [ ] 中 | 音视频播放时自动发现并加载工作区同名字幕文件（`.srt` / `.vtt` / `.ass`） | 播放 `browser-video`/`non-native-video`/`ffmpeg-video` 及音频插件时，通过 `WorkspaceReader` 自动查找工作区匹配字幕文件并支持切换展示
- [ ] 中 | 新增 OpenDocument 文稿与演示查看器及 `./extract`（`.odt` / `.odp`） | 当前仅在 `archive-metadata-viewer` 显示 ZIP 容器目录（`word`/`powerpoint` README 均列为不支持）；LibreOffice 与政务办公高频格式，免装桌面套件本地查看与 Agent 读取刚需强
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
- [ ] 高 | 实现本地分屏文件对比（Side-by-Side Diff） | 法务/财务/研发/设计师高频需免上传对比两份敏感文件（PDF/DOCX 文档、表格、图片/PSD 卷帘与像素差值、代码/JSON）；跨插件复用现有渲染器，打造强差异化平台能力
- [ ] 中 | 为 `StructuredExtractor` 增加按文件/会话级解析缓存（`openSession` 或 Worker 侧有界 LRU） | 避免 `searchExtractor` 跨目标检索与连续 MCP 调用对同一重型 WASM/ZIP/Office/CAD 文件重复全量解析，显著提速并消除 CI 超时风险
- [ ] 中 | 抽取共享 `./extract` 与 Inspector 插件工厂并在 `scripts/check-repo.mjs` 增加 `reportPreview` 门禁 | 在 `@anyfile/viewer-protocol` 抽取 `mapExtractorError` 与目标过滤分页辅助、在 `@anyfile/viewer-ui` 提供自动上报 `reportPreview` 的 `createInspectorViewer`，消除 34 处重复 `mapError` 与 27/76 插件漏报 `unmeasured` 问题
- [ ] 低 | 将 `scripts/check-repo.mjs` 单文件行数上限从 1000 收紧至 600 并拆分 `viewer/agent` 大文件 | 拆分 `viewer/agent/src/e2e.test.ts`（670 行）、`chromium-renderer.ts`（513 行）与 `mcp.ts`（492 行），以 CI 门禁自动落实 600 行规范
- [ ] 低 | 在 `eslint.config.mjs` 启用类型感知异步安全规则与插件不变量静态检查 | 当前仅启用 `eslint-config-next` 默认规则；为 `viewer/**` 与 `src/**` 开启 `@typescript-eslint/no-floating-promises`、`no-misused-promises`，并禁止插件使用 `navigator.language`、`startsWith("zh")`、裸 `innerHTML` 赋值与重复手写本地 `isAbortError`
- [ ] 低 | 收紧 `probe.ts` 体积预算（`probeGzipKiB` 96 → 20）并增加重型依赖静态导入门禁 | 当前 `viewer/plugin-policies.json` 的 96 KiB 上限过宽导致 `pickle-inspector` probe 静默膨胀至 39.3 KiB；收紧预算并在 `scripts/check-repo.mjs` 禁止 `src/probe.ts` 静态导入 `@zip.js/zip.js`/`three`/`mediabunny`/`xlsx` 等重型运行时
- [ ] 低 | 视后续表格插件需求统一 SQLite / Excel / DuckDB 的只读 SQL 校验与分页查询辅助 | 将 `viewer/protocol/src/agent-sql.ts` 与 `duckdb/src/extract-engine.ts` 的只读 SQL 守卫收口为按方言参数化的共享辅助
- [ ] 低 | 在 `scripts/check-repo.mjs` 增加上游依赖与许可资产版本一致性门禁 | 校验 `src/content/plugins.ts` 的 `upstream(...)` 与 `scripts/prepare-license-assets.mjs` 声明的 npm 包版本与 `viewer/plugins/*/package.json` 一致，防止升级依赖后站点署名与许可路径滞后
- [ ] 中 | 在 `@anyfile/runtime-assets` 新增 `createSerializedWorkerClient` 并渐进迁移插件 Worker | 与 `runWorkerTask` 配套覆盖一次性与常驻串行队列 Worker，优先迁移 `mesh-3d` 与 Librevenge 系插件，统一错误/中止/超时与生命周期管理
- [ ] 中 | 抽取 Librevenge / Emscripten SVG-Paged 共享插件工厂并迁移 `publisher`/`coreldraw`/`visio` | 提供 `createSvgEngineWorker`、`createSvgEngineViewer`、`createSvgEngineExtractor` 共享工厂，收口三者重复的 Emscripten Worker、分页画布壳层与 `./extract` 样板
- [ ] 中 | 抽取共享有界 ZIP、压缩原语与 `blobToBinarySource` 辅助（`@anyfile/viewer-protocol`） | 统一 `scene-3d`、`ora-krita`、`medical-volume`、`ofd`、`xps`、`iwork`、`pixelmator-pxd` 重复的有界 ZIP 随机访问、防炸弹限流解压与 gzip/inflate 封装
- [ ] 中 | 推进 Manifest 驱动的插件接线与能力代码生成 | 将领域/图标/PWA 元数据收口至插件 `manifest.ts` 或 `policy.json`，扩展构建期 codegen 生成 Web 注册表、PWA 映射与更完整的 Agent `anyfile formats` 能力清单（含 `./extract`/`sql`/`renderImage`），将单插件接线从 ~10 文件降至 ~3 文件
- [ ] 中 | 建设可组合 2D Canvas / 科学查看器壳层与共享像素辅助（`@anyfile/viewer-ui` + `@anyfile/viewer-rendering`） | 提供统一主题工具栏、状态栏、可折叠元数据抽屉、缩放/适应与 `captureImage()` 钩子的 `CanvasViewerShell`，抽取 `toneMapRgba32f`/`applyChannelMode` 共享像素辅助，并在 `check:repo` 增加未知 `--viewer-*` CSS 变量检查
- [ ] 中 | 抽取 dji-osmo / gopro-max / insta360 的双轨播放与全景渲染到共享包 | DJI 与 GoPro playback 约 375 行仅 64 行不同；需人工浏览器验收三种相机样例
- [ ] 高 | 重新设计 samples 管理与展示 | 统一当前分散在格式页与 `/view` 左栏的示例文件管理与展示方式
- [ ] 中 | 重构 `cad-2d`（`.dxf`）Worker 内解析为分块流式实体扫描 | DXF 字节解码已迁入 Worker，但仍整文件解码为大字符串后交 `dxf-parser` 全量建树（128 MiB）；改为 Worker 内按块流式扫描 DXF 组码与图元，降低峰值内存
- [ ] 中 | 重构 `print-3d`（`.amf` / `.3mf`）XML 解析为 Worker 流式解析 | 当前 `.amf` 与 `.3mf` 内 XML 条目在主线程全量 `DOMParser` 建树（128 MiB）；迁入 Worker 并改为流式 SAX/分块解析顶点与三角形，降低内存放大
- [ ] 中 | 重构 `har`（Web 与 Agent）为流式/分块条目索引与按需正文读取 | 当前整文件读取后全量 `JSON.parse`（128 MiB），大抓包在 Web 与 Agent 512 MiB Worker 易 OOM；改为流式扫描 `log.entries` 建轻量偏移索引，按需分片读取单条请求/响应正文
- [ ] 中 | 重构 `dev-source-map`（Web 与 Agent）为流式/分块索引与按需 `sourcesContent`/VLQ 解码 | 当前整文件 `JSON.parse` 并一次性解码全部 VLQ 映射（128 MiB）；改为流式提取 `sources`/`names` 与按需解码目标行段/源文件内容，避免 512 MiB Worker OOM

## 待处理建议
在每日开发 Agent的执行过程中发现的问题, 更新在这个下方, 每周会经过评估和确认后加入需求池.

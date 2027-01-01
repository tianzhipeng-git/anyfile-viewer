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
- [ ] 低 | 主动拆分逼近 600 行门禁的核心文件（`word/src/extract.ts`、`viewer/protocol/src/index.ts`、`opendocument/src/odf-model.ts`） | 现有 598 / 577 / 586 行已逼近硬上限，按职责拆分为内部模块避免后续功能改动撞门禁
- [ ] 中 | 抽取剩余跨插件子路径枢纽至共享包并禁止 `@anyfile/*-viewer/*` 跨插件导入 | 抽取 `@anyfile/viewer-ooxml`、`@anyfile/viewer-media-probe` 并将 SVG 清理与 TIFF 解码迁入 `@anyfile/viewer-rendering/*`，收口剩余 15 处跨插件子路径导入并在 `check-repo.mjs` 强制禁绝
- [ ] 中 | 用 `policy.json` 声明式能力与合规校验替代 `generate-format-capabilities.mjs` 正则扫描 | 将 `extract`/`query`/`renderImage`/`openEntry` 能力声明收口至各插件 `policy.json` 并在 `assertExtractorCompliance`/`check-repo` 与真实导出交叉校验，消除正则误判并统一 `anyfile formats`、路由与 `docs/format-matrix.md`
- [ ] 中 | 统一只读 SQLite 执行辅助并扩展 `ExtractorSession` 与嵌套条目缓存 | 抽取 Node 侧 `executeReadOnlySqliteQuery` 收口 `sqlite`/`excel`/`stat-data` 3 处重复查询与分页逻辑，将 `worker.ts` 的 `resolveEntryChain` 纳入会话缓存并在 `sqlite`/`archive`/`scientific-data`/`parquet` 等重型插件推广 `createSessionExtractor`
- [!] 低 | 复验并修复 GoPro `.360` 超过 1 GB 大文件播放侧 `preview_error` | 受阻：需要真实 >1 GB GoPro `.360` 样例复验播放阶段 `preview_error`，仓库仅含 97 KB 公开样例，当前环境无此大样例
- [ ] 低 | 为 `browser-audio` / `non-native-audio` / `ffmpeg-audio` 补齐内嵌封面展示 | `docs/domains/audio.md` 候选；展示音频文件内嵌封面图，提升音频预览完整度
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
- [ ] 中 | 新增 Procreate 作品查看器及 `./extract`（`.procreate`） | Procreate 仅限 iPad，`open procreate file on pc/mac/windows` 搜索需求极高，画稿属创作者隐私与商业资产不愿上传
- [ ] 中 | 新增 Hancom Hangul 文档查看器及 `./extract`（`.hwp` / `.hwpx`） | 韩国政务与企业办公事实标准，`open hwp file on mac/online` 搜索痛点强且合同/政务文档涉密严禁上传，AI Agent 无法直接读取
- [ ] 中 | 新增 Adobe InDesign 标记语言查看器及 `./extract`（`.idml`） | 出版与平面设计高频交付格式，`open idml without indesign` 搜索需求强且商业排版稿件涉密不愿上传，适合本地预览与 Agent 结构化提取
- [ ] 低 | 新增 Electron 应用包只读检视器及 `./extract`（`.asar`） | 研发与安全审计高频格式，AI Agent 排查桌面应用依赖与资源时常需检查 `app.asar` 目录结构与文件清单
- [ ] 中 | 新增 3D 打印与 CNC 刀路查看器及 `./extract`（`.gcode`） | `docs/domains/3d.md` 候选；当前仅在 `ace-code-text` 按纯文本打开，制造工艺文件涉密不愿上传且无需重型切片软件，支持本地 3D 路径预览与参数摘要
- [ ] 中 | 新增 Java 序列化只读安全检视器及 `./extract`（`.ser`） | `docs/domains/developer.md` 候选；与 `pickle-inspector` 对齐，只读检查反序列化流结构与风险类引用（零实例化），服务 Web 与 Agent 安全审计
- [ ] 中 | 新增 JVM 性能剖析与堆转储查看器及 `./extract`（`.jfr` / `.hprof`） | `docs/domains/developer.md` 已记录候选；常规依赖 JDK Mission Control / Eclipse MAT 等重型工具，生产环境线程与内存数据高度敏感不愿上传且 AI Agent 无法直接解析
- [ ] 中 | 新增移动端与训练数据集 ML 格式查看器及 `./extract`（`.tflite` / `.tfrecord`） | AI Agent 高频需检查边缘模型结构/量化信息与训练样本，无 TensorFlow 环境时难以直接解析且私有模型与数据不便上传
- [ ] 高 | 实现本地分屏文件对比（Side-by-Side Diff） | 法务/财务/研发/设计师高频需免上传对比两份敏感文件（PDF/DOCX 文档、表格、图片/PSD 卷帘与像素差值、代码/JSON）；跨插件复用现有渲染器，打造强差异化平台能力
- [ ] 中 | 在 `@anyfile/runtime-assets` 新增 `createSerializedWorkerClient` 并渐进迁移插件 Worker | 与 `runWorkerTask` 配套覆盖一次性与常驻串行队列 Worker，优先迁移 `mesh-3d` 与 Librevenge 系插件，统一错误/中止/超时与生命周期管理
- [ ] 中 | 抽取 Librevenge / Emscripten SVG-Paged 共享插件工厂并迁移 `publisher`/`coreldraw`/`visio` | 提供 `createSvgEngineWorker`、`createSvgEngineViewer`、`createSvgEngineExtractor` 共享工厂，收口三者重复的 Emscripten Worker、分页画布壳层与 `./extract` 样板
- [ ] 中 | 建设可组合 2D Canvas / 科学查看器壳层与共享像素辅助（`@anyfile/viewer-ui` + `@anyfile/viewer-rendering`） | 提供统一主题工具栏、状态栏、可折叠元数据抽屉、缩放/适应与 `captureImage()` 钩子的 `CanvasViewerShell`，抽取 `toneMapRgba32f`/`applyChannelMode` 共享像素辅助，并在 `check:repo` 增加未知 `--viewer-*` CSS 变量检查
- [ ] 低 | 迁移 `medical-volume` 的 `slice-renderer.ts` 色表与 256 级 LUT 插值至 `@anyfile/viewer-rendering/colormap` | 另有 5 组 0–255 停靠点色表与 256 级 LUT 插值可复用 `sampleStops`/`stretchRgba8`
- [ ] 中 | 抽取 dji-osmo / gopro-max / insta360 的双轨播放与全景渲染到共享包 | DJI 与 GoPro playback 约 375 行仅 64 行不同；需人工浏览器验收三种相机样例
- [ ] 高 | 重新设计 samples 管理与展示 | 统一当前分散在格式页与 `/view` 左栏的示例文件管理与展示方式
- [ ] 中 | 重构 `cad-2d`（`.dxf`）Worker 内解析为分块流式实体扫描 | DXF 字节解码已迁入 Worker，但仍整文件解码为大字符串后交 `dxf-parser` 全量建树（128 MiB）；改为 Worker 内按块流式扫描 DXF 组码与图元，降低峰值内存
- [ ] 中 | 重构 `print-3d`（`.amf` / `.3mf`）XML 解析为 Worker 流式解析 | 当前 `.amf` 与 `.3mf` 内 XML 条目在主线程全量 `DOMParser` 建树（128 MiB）；迁入 Worker 并改为流式 SAX/分块解析顶点与三角形，降低内存放大
- [ ] 中 | 重构 `har`（Web 与 Agent）为流式/分块条目索引与按需正文读取 | 当前整文件读取后全量 `JSON.parse`（128 MiB），大抓包在 Web 与 Agent 512 MiB Worker 易 OOM；改为流式扫描 `log.entries` 建轻量偏移索引，按需分片读取单条请求/响应正文
- [ ] 中 | 重构 `dev-source-map`（Web 与 Agent）为流式/分块索引与按需 `sourcesContent`/VLQ 解码 | 当前整文件 `JSON.parse` 并一次性解码全部 VLQ 映射（128 MiB）；改为流式提取 `sources`/`names` 与按需解码目标行段/源文件内容，避免 512 MiB Worker OOM

## 待处理建议
在每日开发 Agent的执行过程中发现的问题, 更新在这个下方, 每周会经过评估和确认后加入需求池.

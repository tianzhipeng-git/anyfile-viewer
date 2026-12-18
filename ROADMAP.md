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
- [x] 中 | 修复 `dji-osmo`（`viewer/plugins/dji-osmo`）对有效 `.osv` 误触发 `probe-rejected:isobmff` 回退的问题 | GA4 近 7 天真实用户 6/6 次全部回退、0 次成功（2 名用户，集中在 `100mb_1gb` 与 `over_1gb`）；已支持顺序顶层 box 扫描、`moov > 2 MiB` 按轨稀疏读取、宽容 DJI 标记匹配、8K/6K/4K 正方形双轨（HEVC/AVC）、QuickTime `qt  ` 容器与可选/多声道音频
- [x] 中 | 优化 `insta360`（`viewer/plugins/insta360`）大于 1GB `.insv` 探测与初始化耗时，并补齐剩余边界 `.insv` 探测拒收场景 | 已抽取共享稀疏 `moov` 扫描（消除 `moov > 16 MiB` 拒收并将大文件探测 I/O 降至 < 128 KiB）、增加 `probe`/`open` `WeakMap<File>` 缓存避免重复扫描、双轨首帧音视频并行解码与多/非 AAC/无音轨静音降级、补齐改名配对文件匹配，并优化 FFmpeg 回退（前置兼容/COI 快退 + 打开仅解首帧对）
- [x] 中 | 排查并修复 `mesh-3d`（`viewer/plugins/mesh-3d`）真实 `.glb` / `.fbx` 文件的 `invalid-file` 失败问题 | 已修复 Worker 内 `FBXLoader.createCamera()` 访问 `window.innerWidth/innerHeight` 崩溃、FBX 共享内嵌 `blob:` 纹理提前 revoke、缺 `FileName`/孤立纹理节点与 `UnitScaleFactor<=0`、多网格含空占位几何触发 `inspectObject` 报错，以及 GLB 尾随填充/NUL 填充 JSON/未知 chunk/glTF 2.x 版本/空 `uri` 缓冲与 `EXT_texture_webp`+`KHR_texture_transform` 纹理路由
- [x] 低 | 为 `excel-workbook`（`viewer/plugins/excel`）、`browser-audio`（`viewer/plugins/browser-audio`）与 `dev-array-viewer`（`viewer/plugins/dev-array`）补齐 `reportPreview` 预览上报 | GA4 近 7 天产生 13 次 `unmeasured`（`no-preview-signal`）与 9 次缺失 `open_result` 事件（覆盖 `.slk`/`.xlsx`/`.csv`/`.aac`/`.npz`）；已在三插件内容就绪后上报 `reportPreview({ outcome: "success", kind: ... })`（excel/dev-array 为 `structure`，browser-audio 首次音频数据就绪后为 `static`），并用 `expectPreviewReported` 测试覆盖
- [x] 低 | 为 `gopro-max`（`viewer/plugins/gopro-max`）新增 `.36p`（GoPro MAX 360 照片）支持 | GA4 近 7 天出现 3 次 `unsupported-format` 回退（`1_10mb`）；已把 `.36p` 路由到等距柱状 JPEG 照片探测并新增 MAX2 7680×3840 布局，补齐 SEO 格式页与 360 相机分类/全景查看器内容
- [x] 低 | 为 `powerpoint-presentation`（`viewer/plugins/powerpoint`）补齐 `.ppsx` 放映文件支持 | `viewer/plugins/powerpoint/README.md` 明确列为未支持；与 `.pptx` 同属 OOXML 结构，补齐成本低；已加入 manifest（`.ppsx` 与 slideshow MIME）、archive ZIP 容器回退、PWA 文件关联、SEO `pptx` 格式页别名并更新文案与测试
- [x] 低 | 为 `http-archive`（`viewer/plugins/har`）与 `bittorrent-metadata`（`viewer/plugins/torrent`）补齐有界内容 `probe.ts` | 两插件 README 均记录当前仅凭扩展名路由、缺少内容探测，错改后缀或损坏文件易直接进入无效打开；已新增 `src/probe.ts`（har 有界头/尾 256 KiB 确认顶层 `log.entries`，torrent 只读头 64 KiB 按 bencode 结构扫描顶层 `info` 键），并接入 registry `./probe` 与路由测试
- [x] 低 | 为 `mbox-archive`（`viewer/plugins/mbox`）与 `iso-image`（`viewer/plugins/iso`）补齐 `openEntry` 子项/附件直读能力 | 两插件已能解析邮件附件与镜像目录，补齐后 Agent 可直接用 `--entry` 读取或渲染 `.mbox` 附件与 `.iso` 内嵌文件，无需解包落盘；已实现 mbox `attachment:<邮件序号>:<附件序号>`（`readMessage` 拆分共享 `extractBody` 并新增 `readAttachment` 解码全量附件字节，message 详情列出 entry id）与 iso `entry:<路径>`（或裸路径）按 extent 读文件字节，均带 `maxBytes` 上限，`inspect` 列出最多 50 个 `entry:` 目标
- [x] 低 | 为 `pdfjs-pdf`（`viewer/plugins/pdf`）的 `./extract` 补齐 AcroForm 表单字段、批注与内嵌附件（`openEntry`）提取 | `inspect` 新增 `formFields`/`annotations`/`attachments` 与计数，并追加 `form`、`annotations`、`attachment:<id>` 目标；`read` 支持 `form`/`annotations` 两个 Markdown 目标（`filter` 可用）；`openEntry` 按 `attachment:<id>`（或裸 id/文件名）读取内嵌附件原始字节并带 `maxBytes` 上限；新增 1 个含表单/批注/附件的真实样例
- [x] 低 | 为 `comic-book-reader`（`viewer/plugins/comic-book`）补齐 Node 侧 `renderImage` 与 `openEntry` 单页直读 | 漫画包内嵌页本身为光栅图，当前 `anyfile render` 需冷启动浏览器且忽略 `target`，补齐后可免浏览器按页出图与直读；已新增 `page:N` 目标（`inspect` 最多列 200 个、`read` 返回单页元数据）、`renderImage` 解码 PNG/JPEG 页面并 `downscaleRgba`（共享 `@anyfile/viewer-rendering/png-decode` + `jpeg-js`），`openEntry` 按页面路径或 `page:N` 读取该页字节（受 `maxBytes` 限制）
- [x] 中 | 为 `anyfile render`（`viewer/agent`）支持多 `target` 批量渲染与单次浏览器复用 | 已在 `ChromiumRenderer.renderBatch` / `AgentService.renderFileBatch` 实现单次浏览器启动与单次插件 `open()` 复用按序批量抓图（单批上限 50 个目标、单目标错误内联不中断批次），CLI 支持重复 `--target` + `--out-dir` 输出有序安全文件名与 JSON 摘要，MCP `render_file` 支持 `targets` 数组返回多图与摘要
- [x] 中 | 补齐未支持按 `target` 渲染的表格、文档与设计类插件的渲染目标支持 | 已在 `@anyfile/viewer-rendering/capture` 抽取共享 DOM/SVG/目标解析与 PNG 抓图工具；统一 `word-document`/`legacy-office` 的 `section:N` 与 `page:N` 目标命名；在 `@anyfile/rendering-publication` 补齐 4 个电子书插件（`epub`/`mobi`/`fictionbook`/`chm`）的 `chapter:N`/`page:N` `captureImage`，并补齐 `excel-workbook`（`sheet:<name|N>`）、`xps-reader`/`visio`/`design-source`/`comic-book-reader`（`page:N`）、`mind-map`（`sheet:N`）、`iwork`（`slide:N`/`section:N`/`body`/`text-boxes`/`preview`）与 `microsoft-project`（`tasks`/`resources`/`assignments`）的 `captureImage()` 支持
- [x] 中 | 支持文件内跨 target 全文关键字搜索 | 已在 `@anyfile/agent` 新增 worker 内跨目标检索 `searchExtractor`（`viewer/agent/src/search.ts`）、`AgentService.searchFile`、CLI `anyfile search`（支持 `--query`/`--target`/`--case-sensitive`/`--max-matches`/`--max-per-target`/`--max-bytes`/`--json`/`--out`/`--entry`）与 MCP `search_file` 工具，自动跳过附件/不可读目标、支持目标内游标分页与去重表头，并同步更新 Skill、README 与站点 `/agent` 文档
- [x] 中 | 为表格类文件（Excel / CSV / TSV）增加只读筛选与列投影/查询能力 | 已在 `@anyfile/viewer-protocol` 抽取共享只读 SQLite SQL 校验（`assertReadOnlySqliteSql`/`quoteSqliteIdent`）并与 `sqlite-database` 共用；为 `excel-workbook` 补齐 UTF-8/UTF-16 CSV/TSV 解码、`inspect` 每表 schema 元数据（表头识别与列名去重）以及基于内存 `node:sqlite` 的 `query` 能力（支持列投影、条件筛选、聚合排序、跨表 JOIN、`--target` 单表作用域与 `row:` 游标分页），同步更新 MCP、Skill 与站点文档
- [x] 中 | 为 CAD / 3D 插件（`cad-2d`、`cad-dwg`、`cad-exchange`、`mesh-3d`、`point-cloud`、`print-3d`）补齐结构化 `./extract` | 已为 6 个插件补齐 Node 侧 `./extract` 与合规单测：`cad-2d`（DXF 图层/图元/文字标注/块/包围盒）、`cad-dwg`（LibreDWG WASM 图层/图元/文字/块/包围盒）、`cad-exchange`（STEP/IGES/BREP 纯 TS 头解析 + OCCT WASM 装配树/网格/B-Rep 面与 mm 包围盒）、`mesh-3d`（STL/OBJ+MTL/PLY/OFF/glTF+GLB/FBX/DAE/SKP 层级/网格/材质/动画/图层与包围盒）、`point-cloud`（PCD/XYZ 流式统计与 LAS/LAZ 头/VLR/抽样坐标）、`print-3d`（3MF/AMF 元数据/对象/材质/构建项与包围盒）
- [x] 中 | 为音视频插件（`browser-audio`、`browser-video`、`non-native-audio`、`non-native-video`、`ffmpeg-audio`、`ffmpeg-video`）补齐容器元数据与内嵌字幕 `./extract` | 已抽取共享 `@anyfile/media-extract` 包（有界 `CustomSource` Mediabunny 元数据/标签提取、Ogg Theora 视频头补齐、纯 TS Matroska/WebM 与 ISO-BMFF 内嵌字幕轨道发现与文本/ASS 清理提取，以及 AIFF/ASF/WAVE ADPCM/M4A ALAC/AVI/MPEG-PS/FLV 容器解析），为全部 6 个音视频插件补齐 `./extract`（`summary`/`tracks`/`tags`/`subtitle:<n>` 目标）与合规单测及 MKV/MP4 内嵌字幕样例
- [ ] 中 | 为分层设计插件 `ora-krita`（`.ora`/`.kra`）与 `pixelmator-pxd`（`.pxd`）补齐 `./extract` 与 Node 侧 `renderImage` | 补齐图层树/画布元数据提取与免浏览器合图预览，与 `photoshop-document` 能力对齐
- [ ] 中 | 为 `mesh-3d`（`viewer/plugins/mesh-3d`）补齐 glTF/GLB 的 Draco、Meshopt 与 KTX2 压缩扩展支持 | `docs/domains/3d.md` 与 `viewer/plugins/mesh-3d/README.md` 列为缺口，现代 glTF/GLB 普遍启用压缩
- [ ] 中 | 为 `point-cloud`（`viewer/plugins/point-cloud`）补齐二进制 PCD（`binary` / `binary_compressed`）与颜色/强度属性着色 | `docs/domains/3d.md` 与 `viewer/plugins/point-cloud/README.md` 列为缺口，ROS/LiDAR 场景绝大多数 `.pcd` 为二进制格式
- [ ] 中 | 为 `dicom`（`viewer/plugins/dicom`）补齐 RLE 与常见 JPEG 压缩传输语法的像素解码 | `docs/domains/images.md` 与 `viewer/plugins/dicom/README.md` 记录压缩传输语法当前仅展示元数据，临床导出 DICOM 普遍启用压缩
- [ ] 中 | 为 `sqlite-database`（`viewer/plugins/sqlite`）与 `duckdb-data`（`viewer/plugins/duckdb`）Web 端增加只读 SQL 查询控制台 | 两者 README 均记录 Web 端仅支持内置分页，不支持自定义只读 SQL 查询
- [ ] 中 | `archive-metadata-viewer` 补齐 `.7z` 归档目录查看与 `--entry` 子项读取 | macOS 与浏览器原生打不开 `.7z`，搜索需求高；同步在 `viewer/plugins/archive/src/extract.ts` 接入 `openEntry` 完善 Agent 读取能力
- [x] 低 | 新增 Jupyter Notebook 查看器与 `./extract`（`.ipynb`） | `open ipynb file online without jupyter` 搜索需求高；已新增 `jupyter-notebook` 插件（128 KiB 头尾 probe、按单元格展示 Markdown/代码/输出），`./extract` 提供 `cells` 表与 `cell:<n>` 目标并将内嵌图片换成字节占位，附带 `demo.ipynb` 样例与路由/合规测试
- [x] 低 | 新增金融对账单查看器与 `./extract`（`.ofx` / `.qfx` / `.qbo`） | 银行导出与 QuickBooks/Quicken 标准财务格式，高度隐私敏感绝不愿上传且无付费软件难以查看，支持本地交易汇总与 Agent 读取；已新增 `ofx-statement` 插件：解析 OFX 1.x SGML 与 2.x XML 的 STMTRS/CCSTMTRS/INVSTMTRS 账户摘要、余额与交易表及状态告警，`./extract` 提供 `statements`/`transactions` 表与 `statement:<n>` 详情目标，128 MiB 上限
- [x] 低 | 新增 PyTorch / Pickle 静态安全检视支持（`.pkl` / `.pickle` / `.pt` / `.pth`，扩展 `ml-weights` 或独立插件） | `docs/domains/developer.md` 候选；零反序列化执行即可静态检查张量结构与可疑全局引用，满足 ML 开发者与 Agent 安全审计需求；已新增 `pickle-inspector` 插件：扫描 pickle 协议 0–5 操作码流与 `GLOBAL`/`STACK_GLOBAL` 全局引用并标记常见代码执行入口，读取 PyTorch ZIP 检查点的 `data.pkl` 与归档条目；`./extract` 提供 `globals`/`opcodes`/`entries` 表，256 MiB 与 20,000 操作码上限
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

- Agent `--entry` 递归读取内嵌条目时只按条目文件名扩展名路由：`resolveEntryChain` 对提取出的 `openEntry` 文件调用 `route()`，`invoice.xml` 被 `excel-workbook` 的扩展名 probe 命中后按电子表格读取失败（`mbox` 的 `checklist.txt` 同样被 `ace-code-text` 命中并报 `unsupported-capability`），导致常见附件类型无法通过 `--entry` 直读。建议 `resolveEntryChain` 在按扩展名候选失败后回退到其他候选或按内容 probe 重新路由（本次 mbox/iso 与 pdf 的 `openEntry` 单测未覆盖该链路）。
- 播放音频、视频的时候, 自动去查找工作区上是否有字幕文件, 展示字幕文件.
- lint?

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
- [ ] 中 | 补齐未支持按 `target` 渲染的表格、文档与设计类插件的渲染目标支持 | 核实 `word-document`/`powerpoint-presentation`/`legacy-office` 已支持；剩余 `excel-workbook`、`xps-reader`、`visio`、`iwork`、`design-source`、`mind-map`、`comic-book-reader`、`microsoft-project` 及电子书插件（`epub-reader`/`mobi-reader`/`fictionbook-reader`/`chm-reader`）仍返回 `targetIgnored: true`，且需统一 `word-document`/`legacy-office` 的 `section:N` 与 `page:N` 目标命名
- [ ] 中 | 支持文件内跨 target 全文关键字搜索 | 当前 `--filter` 仅限单 target，面对多页 PDF、多 sheet Excel 或多文件夹 PST 需逐个轮询，跨 target 搜索可大幅减少 Agent 轮次与 token
- [ ] 中 | 为表格类文件（Excel / CSV / TSV）增加只读筛选与列投影/查询能力 | 大型表格仅靠分页 Markdown 读取极易触发字节截断，补齐只读筛选或 SQL 查询可大幅提升 Agent 数据分析效率
- [ ] 中 | 为 CAD / 3D 插件（`cad-2d`、`cad-dwg`、`cad-exchange`、`mesh-3d`、`point-cloud`、`print-3d`）补齐结构化 `./extract` | Agent 处理 `.dxf`/`.dwg`/`.step`/网格/点云/`.3mf`/`.amf` 等工程图纸与模型时除截图外，常需直接读取图层、文字标注、装配树、包围盒与网格统计
- [ ] 中 | 为音视频插件（`browser-audio`、`browser-video`、`non-native-audio`、`non-native-video`、`ffmpeg-audio`、`ffmpeg-video`）补齐容器元数据与内嵌字幕 `./extract` | 目前音视频插件均无 `./extract`，Agent 无法低成本获取时长、编码、音轨/字幕轨清单或内嵌文本字幕
- [ ] 中 | 为分层设计插件 `ora-krita`（`.ora`/`.kra`）与 `pixelmator-pxd`（`.pxd`）补齐 `./extract` 与 Node 侧 `renderImage` | 补齐图层树/画布元数据提取与免浏览器合图预览，与 `photoshop-document` 能力对齐
- [ ] 中 | 为 `mesh-3d`（`viewer/plugins/mesh-3d`）补齐 glTF/GLB 的 Draco、Meshopt 与 KTX2 压缩扩展支持 | `docs/domains/3d.md` 与 `viewer/plugins/mesh-3d/README.md` 列为缺口，现代 glTF/GLB 普遍启用压缩
- [ ] 中 | 为 `sqlite-database`（`viewer/plugins/sqlite`）与 `duckdb-data`（`viewer/plugins/duckdb`）Web 端增加只读 SQL 查询控制台 | 两者 README 均记录 Web 端仅支持内置分页，不支持自定义只读 SQL 查询
- [ ] 中 | 新增邮件查看器（`.eml` / `.msg`） | 解析 RFC 5322 MIME 与 Outlook CFBF `.msg`，展示安全清理正文与附件清单；无 Outlook 打开 `.msg` 搜索痛点极强，邮件高度隐私敏感不愿上传
- [ ] 中 | 新增 Microsoft Access 数据库查看器（`.mdb` / `.accdb`） | `open mdb/accdb online` 与 macOS 查看 Access 搜索痛点极强（Mac/Linux 无原生软件，数据库高度机密）；支持表结构与分页数据查看
- [ ] 中 | `archive-metadata-viewer` 补齐 `.7z` 归档目录查看与 `--entry` 子项读取 | macOS 与浏览器原生打不开 `.7z`，搜索需求高；同步在 `viewer/plugins/archive/src/extract.ts` 接入 `openEntry` 完善 Agent 读取能力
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
- [ ] 中 | 在 `@anyfile/viewer-protocol` 新增 `blobToBinarySource(blob)` 并抽取有界 ZIP 共享辅助 | 统一 `hasZipEndRecord` 与 `WritableStream` 限流条目解压辅助，迁移 `iwork`/`ofd`/`xps`/`ora-krita`/`pixelmator-pxd` 复用
- [ ] 中 | 抽取共享有界 ZIP 与压缩原语（`@anyfile/viewer-protocol/compression` 或 `@anyfile/viewer-io`） | 统一 `isGzipMagic` / `gunzipBounded` / `gunzipPrefix` / `inflateBounded` 与带 EOCD 校验/防炸弹上限的随机访问 `openBoundedZip`，消除 `scene-3d`/`ora-krita`/`medical-volume`/`ofd`/`xps`/`iwork` 等 7+ 插件重复手写 ZIP 与 `DecompressionStream` 包装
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

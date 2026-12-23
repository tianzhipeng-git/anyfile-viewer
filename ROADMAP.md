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
- [x] 高 | 修复 `mesh-3d`（`viewer/plugins/mesh-3d`）`.skp` 大模型打开失败率高与加载耗时过长问题 | 升级 `openskp@1.7.0 -> 1.11.0` 修复旧版 MFC/嵌套组件与远原点兼容；重构 `skp.ts`/`skp.worker.ts`/`skp-adapter.ts` 跳过 `toInstancedGLB` + 二次 `mesh.worker` + `GLTFLoader`/`ObjectLoader` 往返，改为零拷贝 `Transferable` 直接构建 Three.js `InstancedMesh`（支持镜像行列式分桶与进度上报），并将节点上限提至 100,000、实例化绘制按唯一图元计，扩大 ZIP 头扫描窗与全隐藏几何回退
- [x] 低 | 修复 `browser-video`（`viewer/plugins/browser-video`）、`non-native-video`（`viewer/plugins/non-native-video`）与 `gopro-max`（`viewer/plugins/gopro-max`）超过 1 GB 的 `.mov` / `.360` 大文件探测失败与慢探测问题 | GA4 近 7 天真实用户 `over_1gb` `.mov` 出现 1 次 `probe-rejected:isobmff` 回退，`over_1gb` `.360` 出现 1 次 `preview_error` 与 1 次耗时 7.0s 的取消加载；根因是三者都要求 `moov` 完整落在固定探测窗口内（前两者 256 KiB 尾窗、`gopro-max` 2 MiB 上限且假设 `moov` 紧跟首个 `mdat`），长录像的多兆字节样本表必然落空。现统一改用抽到 `@anyfile/media-extract/iso-bmff-sparse` 的 `locateIsoBmffMoov` + 稀疏 `trak` 头读取；`.360` 播放侧 `preview_error` 仍缺真实大样例复验
- [x] 中 | 修复 Agent `--entry` 递归路由（`resolveEntryChain`）仅按扩展名候选匹配导致内嵌附件读取失败的问题 | `excel-workbook` 的 `.xml` probe 改为校验 SpreadsheetML 内容标记；`ace-code-text` 补齐 `./extract`；`worker.ts`/`agent-core.ts` 支持 `openEntry` 与叶节点多候选回退及内容 `magic` 重新路由，并补齐 `mbox`/`iso`/`pdf` 及误命名嵌套容器 `--entry` 单测
- [x] 中 | 为分层设计插件 `ora-krita`（`.ora`/`.kra`）与 `pixelmator-pxd`（`.pxd`）补齐 `./extract` 与 Node 侧 `renderImage` | `ora-krita` 与 `pixelmator-pxd` 均已补齐 `./extract`（`inspect`/`read`/`renderImage`）；`ora-krita` 解析 `stack.xml`/`maindoc.xml` 图层树并用 `decodePng` 免浏览器解码合图，`pixelmator-pxd` 通过 `node:sqlite` 解析 `metadata.info` 画布/图层树并支持 WebP/PNG/JPEG/TIFF 内嵌预览解码
- [x] 中 | 为 `mesh-3d`（`viewer/plugins/mesh-3d`）补齐 glTF/GLB 的 Draco、Meshopt 与 KTX2 压缩扩展支持 | 复用 `three@0.185.1` 内置 Draco/Basis WASM（同源 `/vendor/three/0.185.1/` + `policy.json`）与 `MeshoptDecoder`，补齐 `KHR_draco_mesh_compression`、`EXT_meshopt_compression`/`KHR_meshopt_compression` 与 `KHR_texture_basisu` 的 Web 与 Agent `./extract` 解码及有界预算校验，新增 3 份真实压缩 GLB 样例与单测
- [x] 中 | 为 `point-cloud`（`viewer/plugins/point-cloud`）补齐二进制 PCD（`binary` / `binary_compressed`）与颜色/强度属性着色 | 新增共享 `src/pcd.ts`（含纯 TS LZF 解压、列平面 SoA 解析、`COUNT > 1` 填充与 NaN 跳过、128/256 MiB 有界预算）与 `src/colormap.ts`；扩展 `PointSampler`、LAS/LAZ/XYZ 解析、Web 工具栏着色切换（RGB/强度/高程/纯色）与 Agent `./extract` 属性提取，补齐 `helix-binary.pcd`/`helix-compressed.pcd` 样例与单测
- [x] 中 | 为 `dicom`（`viewer/plugins/dicom`）补齐 RLE 与常见 JPEG 压缩传输语法的像素解码 | 新增封装帧按需索引（`encapsulated.ts`，支持 Basic Offset Table、无 BOT 多帧与 JPEG SOI 分片聚合，单帧 ≤64 MiB）、纯 TS RLE Lossless（`1.2.840.10008.1.2.5`）与 JPEG Lossless SOF3（`1.2.840.10008.1.2.4.57`/`.70`，含 1–7 预测器/点变换/DRI 重启间隔）解码器，以及基于 `jpeg-js@0.4.4` 的 8-bit JPEG Baseline/Extended（`.50`/`.51`）解码与 `YBR_FULL`/`YBR_FULL_422` 转换；Web Worker 与 Agent `./extract` 复用同一链路并补齐 3 份压缩样例与单测
- [x] 中 | 为 `sqlite-database`（`viewer/plugins/sqlite`）与 `duckdb-data`（`viewer/plugins/duckdb`）Web 端增加只读 SQL 查询控制台 | 在 `@anyfile/viewer-ui` 的 `createPagedTableViewer` 新增可折叠只读 SQL 控制台（`sql-console.ts`，支持 `Cmd/Ctrl+Enter` 运行、结果分页、行内错误提示与返回表视图）；`sqlite` 启用 `PRAGMA query_only = ON` 并复用 `assertReadOnlySqliteSql` 分页执行；`duckdb` 抽取共享 `sql-guard.ts`、为单文件格式建 `data` 视图/表并关闭扩展自动安装加载，补齐单测与 README
- [x] 中 | `archive-metadata-viewer` 补齐 `.7z` 归档目录查看与 `--entry` 子项读取 | 新增 `parsers/seven-zip.ts`（32 字节起始头 CRC/边界校验 + 复用同源 `/vendor/comic-archive/3.8.9-anyfile.1/` libarchive+liblzma WASM）、Web Worker（`seven-zip.worker.ts`/`seven-zip-client.ts`）与 `policy.json` 声明；`manifest`/`probe`/`format-registry` 补齐 `.7z`/`.cb7` 识别，Web 端支持目录查看与点击预览，Agent `./extract` 补齐 `inspect`/`read`/`openEntry`（`--entry` 递归读取与加密/上限守卫）及 `archive.7z` 样例与单测
- [x] 中 | 支持打开各种字幕文件, 以及音视频播放时自动发现并加载工作区同名字幕文件（`.srt` / `.vtt` / `.ass`） | 新增共享字幕解析器 `@anyfile/viewer-rendering/subtitles`（支持 `.srt`/`.vtt`/`.ass`/`.ssa`/`.sbv`/`.sub`/`.lrc`/`.ttml`/`.dfxp` 与 UTF-8/UTF-16 BOM，拒绝二进制 VobSub `.sub`）、`@anyfile/viewer-rendering/media-subtitles`（`WorkspaceReader` 同名及语言后缀外挂字幕自动发现、轨道切换与同步叠加显示）与独立插件 `@anyfile/subtitle-viewer`（Web 分页条目表/纯文本/元数据/筛选 + Agent `./extract`）；6 个音视频插件（`browser-video`/`non-native-video`/`ffmpeg-video`/`browser-audio`/`non-native-audio`/`ffmpeg-audio`）均已接入并升级 `workspaceAccess: "optional"`
- [x] 低 | 为 `@anyfile/agent`（`viewer/agent`）批量渲染（CLI `render --target` 与 MCP `render_file` 的 `targets`）支持连续范围语法（如 `page:1-5` / `slide:1-10`） | `AgentService.renderFileBatch` 统一展开 `<prefix>:<start>-<end>`（倒序报 `invalid-argument`，单段超 50 个报 `resource-limit`），CLI 与 MCP 同享；README、SKILL.md 与 MCP 参数说明同步
- [x] 低 | 为 `word-document`（`viewer/plugins/word`，`.docx`）与 `powerpoint-presentation`（`viewer/plugins/powerpoint`，`.pptx`）的 `./extract` 补齐内嵌附件与媒体文件的 `openEntry` 读取 | 与 `pdf`/`outlook-pst`/`mbox-archive`/`iso-image`/`archive-metadata-viewer` 的 `--entry` 能力对齐，便于 Agent 直接读取文档内嵌表格、图表或附件；已在 `ooxml.ts` 抽共享 `readEmbeddedEntry`，按 `entry:<包内路径>`/裸路径/唯一文件名读取非 XML 部件，`inspect` 以 `kind: "entry"` 目标列出（上限 50，超出报 `targetsTruncated`），SKILL.md 与 MCP 说明同步
- [x] 中 | 为 `scientific-data`（`viewer/plugins/scientific-data`）补齐按数据集 `target` 渲染 2D 切片热力图（`captureImage` 与 Node 侧 `renderImage`） | 新增纯像素热力图渲染与目标解析模块 `heatmap-render.ts`（与 Web `heatmap.ts` 共用调色板/范围计算，支持默认首个 2D+ 数值数据集、`dataset:<path>`、裸路径及 3D+ 外层轴切片 `:<i0>[,<i1>,...]` 与 `maxDimension` 有界降采样），接入 Web `captureImage` 与 Node `./extract` `renderImage`，并补齐 HDF5/NetCDF-4/NetCDF Classic/MATLAB 单测与 README
- [x] 中 | 为 `archive-metadata-viewer`（`viewer/plugins/archive`，`.rar`）与 `outlook-pst`（`viewer/plugins/pst`，内嵌邮件附件）补齐 Agent `openEntry` 子项读取 | `archive` 复用同源 `comic-archive` libarchive WASM（`readLibarchiveEntry`）补齐 RAR 4.x/5.x 与 SFX 成员的 `read`/`openEntry`（含 128 MiB 上限与加密头/成员 `encrypted-file` 守卫）；`pst` 在 `PstArchive.attachmentEntry` 解析 `attachMethod === 5` 的 `PtypObject` 子节点并支持多层嵌套附件链，`openEntry` 导出内嵌邮件为 Markdown（含 RTF 回退与大小/深度守卫），补齐插件单测、`entry-routing` 端到端测试与 README
- [x] 中 | 为 `archive-metadata-viewer`（`viewer/plugins/archive`）补齐 `.tar.bz2` / `.tar.xz` / `.tar.zst` 压缩 TAR 目录浏览与 `openEntry` 读取 | 新增纯 TS 流式解码器 `bzip2-stream.ts`（含 BWT/RLE1/块与流 CRC32/多流）与 `xz-stream.ts`+`lzma2.ts`（含 LZMA2/Delta/BCJ-x86/CRC32/CRC64/64 MiB 字典上限），复用 `fzstd@0.1.1` 实现 `zstd-stream.ts`（128 MiB 窗口上限）；将 `gzip-tar.ts` 泛化为 `compressed-tar.ts` 接入 `parse.ts`/`extract-members.ts`/`probe.ts`，Web 端目录与点击预览、Agent `./extract` 与 `--entry` 均已打通并补齐 `archive.tar.bz2` 样例与全链路测试
- [ ] 中 | 为 `jupyter-notebook`（`viewer/plugins/jupyter-notebook`）补齐单元格内嵌输出图片（PNG/JPEG/安全 SVG）展示与 Agent `openEntry`/`renderImage` 提取 | `docs/domains/developer.md` 与插件 README 记录当前内嵌图表仅显示字节占位，数据科学 notebook 普遍依赖内嵌可视化输出
- [ ] 中 | 为 `ifc`（`viewer/plugins/ifc`）Web 端与 `./extract` 补齐 BIM 属性集（`IfcPropertySet`）与空间层级树（Project/Site/Building/Storey） | `viewer/plugins/ifc/README.md` 记录缺少属性表与完整空间层级，建筑工程与 Agent 查属性刚需强
- [ ] 中 | 为 `cad-2d`（`viewer/plugins/cad-2d`）补齐二进制 DXF（Binary DXF）解析支持 | `docs/domains/3d.md` 与 `viewer/plugins/cad-2d/README.md` 记录当前仅支持 ASCII DXF，AutoCAD 与机械 CAD 导出的二进制 `.dxf` 无法打开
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
- [ ] 中 | 新增 PCB 制造 Gerber 与钻孔查看器及 `./extract`（`.gbr` / `.gtl` / `.gbl` / `.gts` / `.gbs` / `.gto` / `.gbo` / `.drl`） | Web 与 Agent 双端高价值；`gerber viewer online` 搜索需求强，商业电路板设计高度涉密不愿上传云端，常规依赖 KiCad/Altium/CAM350 等重型 EDA 软件，支持本地检视各铜层/丝印/钻孔摘要与渲染预览
- [x] 低 | 新增 Garmin FIT 运动与生理记录查看器及 `./extract`（`.fit`） | 新增 `garmin-fit` 插件：自研 FIT 解码器（定义/数据消息、压缩时间戳、CRC 校验）按 profile 缩放生成文件标识、设备、运动摘要、圈段与记录点视图，Agent `./extract` 提供 `summary`/`sessions`/`laps`/`records`/`events`/`devices`/`messages` 分页表；样例为用 `fit_tool` 生成并经官方 Garmin FIT SDK 验证的跑步活动文件
- [ ] 中 | 新增 Microsoft OneNote 笔记查看器及 `./extract`（`.one` / `.onepkg`） | Web 与 Agent 双端高价值；macOS/Linux 用户 `open .one file without onenote` 搜索需求强，个人与企业笔记高度私密不愿上传在线转换器，专有二进制格式无法被 Agent 原生解析
- [x] 低 | 新增应用程序崩溃转储 Minidump 查看器及 `./extract`（`.dmp` / `.mdmp`） | 新增 `minidump` 插件：自研 MDMP 解析器按字节范围读取流目录与 ThreadList/ModuleList/Exception/SystemInfo/MiscInfo/MemoryList/MemoryInfoList/ThreadNames 流，Web 端用共享 Inspector UI Kit 展示异常、线程、模块、已捕获内存范围与流目录；Agent `./extract` 提供 `overview`/`exception`/`threads`/`modules`/`memory`/`streams` 分页表；样例为 Google Breakpad 测试集中的 Windows x86 访问违例转储
- [ ] 中 | 新增机器人与具身智能录包查看器及 `./extract`（`.mcap` / `.bag`） | Agent 与机器人工程高价值；ROS 1 `.bag` 与 ROS 2/Foxglove `.mcap` 为标准二进制遥测录包，常规依赖重型 ROS/Foxglove 环境且采集数据涉密不便上传，支持本地检视 Topic/Schema 与消息抽样
- [ ] 中 | 新增操作系统安装包只读检视器及 `./extract`（`.msi` / `.deb` / `.rpm`） | Agent 供应链审计与跨平台高频需求；在 macOS/Linux/Windows 跨平台检视安装包元数据、文件清单与安装脚本无需执行不可信安装程序，避免安全风险且 Agent 无法直接读取二进制包头与数据库流
- [x] 低 | 新增天文与科学 FITS 图像及表格查看器及 `./extract`（`.fits` / `.fts`） | `docs/domains/images.md` 候选；科研与天文爱好者 `fits viewer online` 需求明确，免装重型 DS9/FITS Liberator 即可本地查看 HDU 头、WCS 元数据、图像与数据表，亦便于 Agent 直接提取科学表与头字段 新增 `fits` 插件：纯 TS 解析 HDU 头卡片链（关键字、值、注释）、灰度图像拉伸预览（8/16/32/64 位整型与 32/64 位浮点、`BSCALE`/`BZERO`、数值统计）与 WCS 字段、BINTABLE/ASCII 表分页行；Web 端用共享 Inspector UI Kit + `InteractiveViewport` 画布，图像在一次性 Worker 中解码；Agent `./extract` 提供 `overview`/`header:<n>`/`image:<n>`/`table:<n>` 目标与 `renderImage`；样例为 astropy 生成的 64×48 float32 星云图像（含 WCS）与 20 行 BINTABLE 星表
- [ ] 高 | 新增 Rhino 3D 模型查看器及 `./extract`（`.3dm`） | 工业设计与建筑高频痛点；`open 3dm file without rhino` 搜索需求高，Rhinoceros 为昂贵商业桌面软件且设计模型属核心商业机密严禁上传云端，补齐 CAD/3D 覆盖
- [ ] 高 | 新增汽车与测试测量 ASAM MDF4 波形查看器及 `./extract`（`.mf4` / `.mdf`） | 汽车电子与嵌入式高频二进制格式；依赖昂贵桌面套件（Vector CANoe/CANalyzer）且路测 CAN/ECU 数据严格保密，分块压缩二进制结构无法被 AI Agent 用短脚本解析
- [ ] 高 | 实现本地分屏文件对比（Side-by-Side Diff） | 法务/财务/研发/设计师高频需免上传对比两份敏感文件（PDF/DOCX 文档、表格、图片/PSD 卷帘与像素差值、代码/JSON）；跨插件复用现有渲染器，打造强差异化平台能力
- [ ] 中 | 为 `StructuredExtractor` 增加按文件/会话级解析缓存（`openSession` 或 Worker 侧有界 LRU） | 避免 `searchExtractor` 跨目标检索与连续 MCP 调用对同一重型 WASM/ZIP/Office/CAD 文件重复全量解析，显著提速并消除 CI 超时风险
- [ ] 中 | 抽取共享 `./extract` 与 Inspector 插件工厂并在 `scripts/check-repo.mjs` 增加 `reportPreview` 门禁 | 在 `@anyfile/viewer-protocol` 抽取 `mapExtractorError` 与目标过滤分页辅助、在 `@anyfile/viewer-ui` 提供自动上报 `reportPreview` 的 `createInspectorViewer`，消除 34 处重复 `mapError` 与 27/76 插件漏报 `unmeasured` 问题
- [x] 低 | 将 `scripts/check-repo.mjs` 单文件行数上限从 1000 收紧至 600 并拆分 `viewer/agent` 大文件 | 上限已收紧至 600 并同步 `AGENTS.md`；`viewer/agent/src/e2e.test.ts`（670 行）拆为 CLI 侧 `e2e.test.ts`、MCP 侧 `mcp-e2e.test.ts` 与共享 `e2e-harness.ts`，全仓已无超过 600 行的受检文件
- [x] 低 | 在 `eslint.config.mjs` 启用类型感知异步安全规则与插件不变量静态检查 | 当前仅启用 `eslint-config-next` 默认规则；为 `viewer/**` 与 `src/**` 开启 `@typescript-eslint/no-floating-promises`、`no-misused-promises`，并禁止插件使用 `navigator.language`、`startsWith("zh")`、裸 `innerHTML` 赋值与重复手写本地 `isAbortError` 已接入 `typescript-eslint@8.68.0` 的 `projectService` 开启上述两条类型感知规则，并用 `no-restricted-syntax` 对 `viewer/plugins/**` 检查四条插件不变量；清理 85 处违规（测试 `dispose` 改 `await`、Worker `message` 监听同步包装后再 `void` 调 async 处理、异步事件处理改同步包装），10 个插件的本地 `isAbortError` 换用 `@anyfile/viewer-protocol` 的 `isViewerAbortError`，`ogg-viewer` 改 `<style>` 注入，chm 的 `<template>` 清理用注释豁免
- [x] 低 | 收紧 `probe.ts` 体积预算（`probeGzipKiB` 96 → 20）并增加重型依赖静态导入门禁 | `viewer/plugin-policies.json` 的 `probeGzipKiB` 收紧至 20 KiB（当前最大 `dicom` probe 15.5 KiB gzip，`pickle-inspector` 3.6 KiB，未复现 39.3 KiB 的膨胀）；`scripts/check-repo.mjs` 沿 `probe.ts`/`browser-probe.ts` 的相对导入图禁止静态导入 `@zip.js/zip.js`/`three`/`mediabunny`/`xlsx` 等重型运行时
- [x] 低 | 视后续表格插件需求统一 SQLite / Excel / DuckDB 的只读 SQL 校验与分页查询辅助 | 在 `viewer/protocol/src/read-only-sql.ts` 新增按方言参数化的 `assertReadOnlySqlQuery`（`sanitize`/`firstWords`/`writePattern`/`explain`/`pragmas` 可配），`agent-sql.ts` 的 `assertReadOnlySqliteSql` 与 `duckdb` 的 `assertReadOnlySql` 改为传入各自方言，行为不变并补齐共享守卫单测；分页输出已由 `renderMarkdownTablePage`/`parsePositionCursor` 共享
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

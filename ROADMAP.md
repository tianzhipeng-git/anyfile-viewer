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
- [ ] 中 | 排查并提升 `mesh-3d`（`viewer/plugins/mesh-3d`）对大体积 `.skp` 模型的解析容量与版本兼容 | GA4 近 7 天 `skp` 失败率 100%（4/4，3 名独立用户），其中 3 次在 `100mb_1gb` 触发 `resource-limit`，1 次在 `10_100mb` 触发 `invalid-file`
- [ ] 中 | 排查 `insta360`（`viewer/plugins/insta360`，`.insv` / `.lrv` / `.insp`）高比例探测降级为 `hex-viewer` 的原因并补齐机型/变体兼容 | GA4 近 7 天 `insv` 降级 10/30（33.3%，4 用户）、`lrv` 降级 5/11（45.5%）、`insp` 降级 3/4（75%，2 用户），`viewers_insta360` 入口降级 16 次 vs 成功 6 次
- [x] 低 | 修复 `archive-metadata-viewer`（`viewer/plugins/archive`）缺少预览完成信号上报并优化大体积 `.aab`/ZIP 归档元数据解析耗时 | 已在 `viewer/plugins/archive/src/index.ts` 挂载视图后上报 `reportPreview({ outcome: "success", kind: "structure" })`，消除 `unmeasured`/`no-preview-signal`；`zip-adapter.ts` 单次遍历同时累计路径字节，去掉每条目重复 `TextEncoder` 编码开销。新增 `index.test.ts` 覆盖上报。提交 `agent/2026-12-06-archive-preview-signal`
- [x] 低 | 修复 `pst` 4K 压缩数据块的无界 `new Response(stream).arrayBuffer()` 解压 | 已改用 `@anyfile/viewer-protocol` 的 `readStreamBounded(stream, expected)`，超过声明的 `cbInflated` 即取消并抛 `invalid-file`，杜绝解压炸弹；新增 `ndb.test.ts` 覆盖正常/超限/过短/中止。提交 `agent/2026-12-06-pst-bounded-inflate`
- [ ] 中 | 优化容器类插件子项流式解压与前置校验 | `ml-weights`（Safetensors/GGUF 改为流式/分片解析张量头而非整块读入）、`iwork`（补充流式解压上限防炸弹）、`ofd`/`xps`（XML part 按需/流式解析）、`scientific-data`（MAT v4/v5 改为范围读头）、`mind-map`（`.mm` 前置大小校验）、`sqlite`（无 `filePath` 回退路径补充流式/分片校验）；不通过简单砍小正常大文件上限降低能力
- [x] 中 | 重构站点顶部导航与首页布局：顶部合并为 Formats 与能力入口、精简首页首屏并新增 AI Agent 区块 | 已收敛顶部 4 组格式分类下拉为 Formats（含 `/formats` 入口与分组）+ AI Agent + Integrations，保留 Install App / Feedback / 语言 / 打开文件；精简首页首屏并新增 AI Agent 接入区块引流至 `/agent`。提交 `agent/2026-12-06-nav-home-formats`
- [x] 低 | 在网站新增可检索的支持格式清单页（`src/app/[locale]/formats/page.tsx`）与仓库能力矩阵 | 已新增 `src/lib/format-matrix.ts`、`src/app/[locale]/formats/page.tsx`、`src/components/formats-directory.tsx` 及自动生成脚本 `scripts/generate-format-matrix.mjs` → `docs/format-matrix.md`，支持按扩展名/别名/类别/Web 与 Agent 能力检索。提交 `agent/2026-12-06-nav-home-formats`
- [x] 低 | 为 `pdfjs-pdf`（`viewer/plugins/pdf`）启用文本层以支持 PDF 文本选择与复制 | 已为 `PagedDocumentSource` 实现 `getPageText`（`pdf-text.ts`：用未缩放视口把 `getTextContent()` 文本 run 换算为页面分数坐标），复用共享分页外壳的透明可选文本层与「文本层」开关；新增 `pdf-text.test.ts`。提交 `agent/2026-12-07-pdf-text-layer`
- [x] 低 | 为 `ace-code-text`（`viewer/plugins/code`）支持常见非 UTF-8 文本编码切换（GBK / Shift-JIS / Latin-1） | 已新增工具栏编码切换（`src/encodings.ts`，默认 BOM 嗅探），Ace（≤4 MiB）与大文件虚拟窗口两种模式均可在 UTF-8/GBK/GB18030/Big5/Shift_JIS/EUC-JP/EUC-KR/Windows-1252/UTF-16 间切换并重新解码；新增 `encodings.test.ts` 与虚拟窗口切换用例。提交 `agent/2026-12-07-code-encoding`
- [x] 低 | 为 CLI `anyfile inspect` 补齐多文件批量探测并在 `inspect` 明确 Chromium 渲染能力（`viewer/agent/src/cli-main.ts`、`viewer/agent/src/worker.ts`） | CLI `inspect` 现接受多个位置参数批量探测（单路径保持对象输出，多路径输出 `{path, result|error}` 数组；`--entry` 与多路径互斥）；`InspectResult` 新增 `renderEngines`（`chromium` 恒可用，含原生渲染器时加 `node-pixel`），`worker.route()` 计算并在 SKILL/README/MCP 描述同步说明。`e2e.test.ts` 新增批量探测与 `renderEngines` 用例。提交 `agent/2026-12-08-cli-inspect-batch`
- [x] 低 | 为 MCP `list_directory` 增加分页、条数上限与名称过滤（`viewer/agent/src/agent-core.ts`、`viewer/agent/src/mcp.ts`） | 已在 `AgentService.listDirectory` 增加 `filter`（大小写不敏感子串）+ `limit`（默认 200、上限 1000）+ 不透明 `cursor` 偏移分页，返回 `total`/`truncated`/`nextCursor`，MCP schema 同步 `filter`/`limit`/`cursor`；`core.test.ts` 覆盖分页不重叠与过滤。提交 `agent/2026-12-06-mcp-list-dir-paging`
- [ ] 中 | 让 Agent 宿主的 DuckDB 侧也支持 Parquet / JSON | Web 侧联网从 R2/同源 `custom_extension_repository` 动态 `LOAD parquet`，但 Agent 必须离线且 `public/vendor/duckdb/1.32.0/extensions/` 不存在导致 `read_parquet` 报 `runtime-unavailable`；在 `prepare-duckdb-assets.mjs` 下载 `v1.4.3 wasm_eh` 的 `parquet.duckdb_extension.wasm`（约 2.9 MiB，写 `vendor/manifest.json` 校验）及可选 `json.duckdb_extension.wasm`（约 0.78 MiB），并在 `viewer/plugins/duckdb/policy.json` 纳入 extensions pattern
- [ ] 中 | 补齐未支持按 `target` 渲染的表格、文档与设计类插件的渲染目标支持 | 核实 `word-document`/`powerpoint-presentation`/`legacy-office` 已支持；剩余 `excel-workbook`、`xps-reader`、`visio`、`iwork`、`design-source`、`mind-map`、`comic-book-reader`、`microsoft-project` 及电子书插件（`epub-reader`/`mobi-reader`/`fictionbook-reader`/`chm-reader`）仍返回 `targetIgnored: true`，且需统一 `word-document`/`legacy-office` 的 `section:N` 与 `page:N` 目标命名
- [ ] 中 | 支持文件内跨 target 全文关键字搜索 | 当前 `--filter` 仅限单 target，面对多页 PDF、多 sheet Excel 或多文件夹 PST 需逐个轮询，跨 target 搜索可大幅减少 Agent 轮次与 token
- [ ] 中 | 为表格类文件（Excel / CSV / TSV）增加只读筛选与列投影/查询能力 | 大型表格仅靠分页 Markdown 读取极易触发字节截断，补齐只读筛选或 SQL 查询可大幅提升 Agent 数据分析效率
- [ ] 中 | 为 CAD / 3D 插件（`cad-2d`、`cad-dwg`、`cad-exchange`、`mesh-3d`、`point-cloud`、`print-3d`）补齐结构化 `./extract` | Agent 处理 `.dxf`/`.dwg`/`.step`/网格/点云/`.3mf`/`.amf` 等工程图纸与模型时除截图外，常需直接读取图层、文字标注、装配树、包围盒与网格统计
- [ ] 中 | 为音视频插件（`browser-audio`、`browser-video`、`non-native-audio`、`non-native-video`、`ffmpeg-audio`、`ffmpeg-video`）补齐容器元数据与内嵌字幕 `./extract` | 目前音视频插件均无 `./extract`，Agent 无法低成本获取时长、编码、音轨/字幕轨清单或内嵌文本字幕
- [ ] 中 | 为 `postscript-document`（`.eps`/`.epsf`/`.epsi`/`.ps`/`.ai`，`viewer/plugins/postscript`）补齐 `./extract` | 已有按页渲染但无 `./extract`，Agent 无法免 Chromium 读取 DSC 元数据（页数、尺寸、标题）与内嵌文本
- [ ] 中 | 为分层设计插件 `ora-krita`（`.ora`/`.kra`）与 `pixelmator-pxd`（`.pxd`）补齐 `./extract` 与 Node 侧 `renderImage` | 补齐图层树/画布元数据提取与免浏览器合图预览，与 `photoshop-document` 能力对齐
- [x] 低 | 为 `x509-certificate`（`viewer/plugins/certificate`）扩展 CSR（`.csr`）与 PKCS#7（`.p7b`/`.p7c`）只读结构检查 | 已新增 `src/container.ts`：按外层结构区分证书/CSR/PKCS#7；CSR 解析使用者、公钥、签名算法与 `extensionRequest` 请求扩展，PKCS#7 从 `SignedData` 提取内嵌证书复用 `parseCertificate`；`probe` 按 PEM 标签与 DER 外层序列识别 CSR/P7B，Manifest 增加 `.csr`/`.p7b`/`.p7c`；UI 与 `./extract` 均支持 CSR 展示/提取。新增 `container.test.ts` 及 probe/index/extract 用例与 OpenSSL 生成的 CSR（PEM/DER）与 PKCS#7 样例。提交 `agent/2026-12-08-cert-csr`
- [x] 低 | 为 `ffmpeg-audio`（`viewer/plugins/ffmpeg-audio`）补齐 M4A ALAC 与 WAV IMA/MS ADPCM 音频播放 | 新增共享 `@anyfile/ffmpeg-playback` 的 `probe-m4a`（`moov` 内单个 ALAC 音轨且无视频轨，拒绝 AAC/含视频轨 MP4）与 `probe-riff`（`fmt ` code 0x0011 IMA / 0x0002 MS，按块与每块采样数估算时长）；`ffmpeg-audio` 接入 `.m4a`/`.wav`，AAC 与线性 PCM 仍由 `browser-audio` 承接；`docs/domains/audio.md` 两行升级为 implemented。新增真实样例与 `probe-audio.test.ts`、路由用例。提交 `agent/2026-12-09-ffmpeg-audio-alac-adpcm`
- [ ] 中 | 为 `mesh-3d`（`viewer/plugins/mesh-3d`）补齐 glTF/GLB 的 Draco、Meshopt 与 KTX2 压缩扩展支持 | `docs/domains/3d.md` 与 `viewer/plugins/mesh-3d/README.md` 列为缺口，现代 glTF/GLB 普遍启用压缩
- [ ] 中 | 为 `sqlite-database`（`viewer/plugins/sqlite`）与 `duckdb-data`（`viewer/plugins/duckdb`）Web 端增加只读 SQL 查询控制台 | 两者 README 均记录 Web 端仅支持内置分页，不支持自定义只读 SQL 查询
- [ ] 中 | 新增邮件查看器（`.eml` / `.msg`） | 解析 RFC 5322 MIME 与 Outlook CFBF `.msg`，展示安全清理正文与附件清单；无 Outlook 打开 `.msg` 搜索痛点极强，邮件高度隐私敏感不愿上传
- [ ] 中 | 新增 Microsoft Access 数据库查看器（`.mdb` / `.accdb`） | `open mdb/accdb online` 与 macOS 查看 Access 搜索痛点极强（Mac/Linux 无原生软件，数据库高度机密）；支持表结构与分页数据查看
- [ ] 中 | `archive-metadata-viewer` 补齐 `.7z` 归档目录查看与 `--entry` 子项读取 | macOS 与浏览器原生打不开 `.7z`，搜索需求高；同步在 `viewer/plugins/archive/src/extract.ts` 接入 `openEntry` 完善 Agent 读取能力
- [ ] 中 | 新增 JPEG 2000 图像支持（`.jp2` / `.j2k` / `.jpx`） | 标准 JP2 图像当前降级为 hex viewer；GIS、医学影像与档案数字化高频使用，非 Safari 浏览器原生不支持
- [ ] 中 | 新增网络抓包查看器（`.pcap` / `.pcapng`） | 解析包头与常见 TCP/UDP/DNS/HTTP 摘要、筛选与载荷检查；排查问题常需安装 Wireshark，流量数据极度敏感不愿上传
- [ ] 中 | 新增地理轨迹与矢量数据查看器（`.geojson` / `.gpx` / `.kml` / `.shp`） | 纯本地 2D 坐标投影与属性表展示（不请求在线地图瓦片）；替代 QGIS / Google Earth，符合地理数据免上传场景
- [x] 低 | 新增标准邮箱归档查看器（`.mbox`） | 已新增插件 `viewer/plugins/mbox`（ID `mbox-archive`）：按行首 mbox `From ` 分隔行有界分块索引（512 KiB 分块、支持大文件 `file.slice()` 惰性读），逐封解码 RFC 2047 主题、quoted-printable/Base64 正文、multipart/alternative 与 multipart/mixed、HTML 去标签与字符集；Web 端提供发件人/主题/日期列表、筛选、分页与详情（正文、原始邮件头、附件清单），≤2000 封时统计整档最早/最晚日期与附件总数；`./extract` 提供 `messages` 表格与 `message:<n>` 详情（正文上限 16 KiB）并接入 PWA 文件关联。提交 `agent/2026-12-09-mbox-viewer`
- [x] 低 | 新增 ISO 9660 光盘镜像目录查看器（`.iso`） | 已新增插件 `viewer/plugins/iso`（ID `iso-image`）：按扇区 `File.slice`/`BinarySource` 随机读取卷描述符与递归目录记录（Joliet SVD 优先保留原始大小写），展示卷标、块布局与可筛选目录/文件树；`./extract` 提供卷元数据 `inspect` 与分页/可筛选的 `tree` 目录清单；`probe` 仅读文件头至主卷描述符；PWA 文件关联、站点插件页与 `iso` 格式页同步。提交 `agent/2026-12-10-iso-viewer`
- [x] 低 | 新增自描述二进制文档查看器（`.bson` / `.cbor` / `.msgpack`） | 已新增插件 `viewer/plugins/self-describing-binary`（ID `self-describing-binary`）：纯 JS 的 BSON/CBOR/MessagePack 解码器还原为可展开值树（映射/数组/整数/浮点/字符串/二进制/时间戳/布尔/空值），识别 CBOR 时间戳标签与 MessagePack 时间戳扩展；BSON 按长度前缀文档结构校验，CBOR/MessagePack 按扩展名+前导字节识别；`./extract` 提供 `inspect`（格式与顶层目标）与分页/可筛选 JSON `read`（root 或 `key:<name>`）；深度 2048、值 50 万、文件 64 MiB 上限；PWA 文件关联、站点插件页与 bson/cbor/msgpack 格式页同步。提交 `agent/2026-12-10-self-describing-binary`
- [ ] 中 | 新增 R 数据集查看器（`.rds` / `.rdata` / `.rda`） | 补齐统计数据格式缺口（已有 SPSS/Stata/SAS）；`open rds/rdata without R` 搜索需求高、科研/临床数据涉密，Agent 无法直接解析 R XDR/SEXP 二进制树
- [ ] 中 | 新增 Windows 事件日志查看器（`.evtx`） | macOS/Linux 无原生查看工具且安全审计日志严禁上传；专有 BinXML 分块格式无法被 Agent 直接读取，适合结构化提取与事件筛选
- [ ] 中 | 新增 Apache Avro 数据查看器（`.avro`） | 大数据/Kafka/数据仓库高频二进制导出格式，与 Parquet/Arrow 互补；本地常需 Java/Spark 工具且生产数据不便上传
- [ ] 中 | 新增 ONNX 神经网络模型查看器（`.onnx`） | 扩展 `ml-weights` 覆盖跨框架模型标准，免安装 Python/Netron 即可查看网络拓扑、opset、输入输出张量与参数统计（涉密模型免上传）
- [ ] 中 | 新增 GIMP 原生图像查看器（`.xcf`） | `docs/domains/images.md` 已记录；`open xcf without gimp` 搜索需求高，补齐与 PSD/Krita/PXD 对齐的图层图像覆盖
- [x] 高 | 新增 Microsoft Publisher 查看器（`.pub`） | 已自建 `libmspub` 0.1.6 + `librevenge` 0.0.5 WASM 运行时（`tools/libmspub-build/` → `third_party/libmspub/0.1.6-anyfile.1/`，905 KiB `mspub.wasm` 同源分发）并新增插件 `viewer/plugins/publisher`（ID `microsoft-publisher`）：`probe` 校验 OLE2 复合头排除纯文本 SSH `.pub` 公钥；Web 端在可取消 Worker 中解析并通过 `@anyfile/viewer-rendering/paged` 以隔离 `<img>`→`<canvas>` 呈现多页文档、缩略图侧栏、缩放与 `captureImage({ target: "page:N" })`；`./extract` 提取页尺寸、OLE 文档属性与分页 Markdown 文本；补齐真实样例、测试与站点格式/插件页。提交 `agent/2026-12-10-mspub-viewer`
- [x] 高 | 新增 GB 级超大日志与结构化文本流式查看器 | 已新增插件 `viewer/plugins/large-log`（ID `large-log-stream`）：基于 256 KiB 滑动字节窗口秒开多 GB `.log`/`.syslog`/`.err`/`.trace`/`.jsonl`/`.ndjson`/`.csv`/`.tsv`/`.txt` 并实现虚拟滚动、日志级别高亮/筛选、编码切换与结构化行详情抽屉（JSONL 字段表 + 格式化 JSON、CSV/TSV 表头键值表）；512 KiB 分块流式正则搜索在 Web Worker 中增量推送匹配并高亮命中与支持回跳上下文；`probe` 按大小自动路由（专属日志扩展名恒为等级 4，共享 `.jsonl`/`.ndjson`/`.csv`/`.tsv`/`.txt` 在 `< 16 MiB` 保持等级 2 不破坏原有默认查看器、`>= 16 MiB` 自动升至等级 4 接管超大文件）；`./extract` 提供范围读 `inspect` 与 `lines`/`head`/`tail` 流式正则过滤。提交 `agent/2026-12-09-large-log-viewer`
- [ ] 高 | 新增 CorelDRAW 矢量文件查看器（`.cdr`） | 印刷/设计行业搜 `open cdr without coreldraw` 痛点极强（软件昂贵且偏 Windows，设计稿涉密）；需渲染矢量页
- [ ] 高 | 实现本地分屏文件对比（Side-by-Side Diff） | 法务/财务/研发/设计师高频需免上传对比两份敏感文件（PDF/DOCX 文档、表格、图片/PSD 卷帘与像素差值、代码/JSON）；跨插件复用现有渲染器，打造强差异化平台能力
- [ ] 低 | 为缺少真实样例的插件补 `examples/`，逐个移出 `scripts/check-repo.mjs` 的 `PLUGINS_WITHOUT_SAMPLES` | 剩余 9 个：`code`、`hex`、`cad-dwg`、`cad-exchange`、`dji-osmo`、`ffmpeg-video`、`gopro-max`、`insta360`、`pixelmator-pxd`（优先补 `code`、`hex`）
- [ ] 低 | 为 `ffmpeg-video` / `ffmpeg-audio` 补齐站点插件页与格式页，并移出 `scripts/check-repo.mjs` 的 `UNPUBLISHED_PLUGINS` | 两个回退插件当前仅注册未发布站点页面，补齐后完善插件目录与格式覆盖统计
- [ ] 低 | 在 `@anyfile/runtime-assets` 新增一次性 Worker 执行器（`runWorkerTask`）并明确默认 Worker / `./extract` 规范 | 封装一次性请求、超时、`AbortSignal` 与 `ViewerError` 还原，替代 `scene-3d` 手写封装并迁移 `medical-volume` 大体数据解码至 Worker；在 `docs/plugin-development.md` 明确 Worker 与 `./extract` 的默认要求
- [ ] 中 | 抽取共享有界 ZIP 与压缩原语（`@anyfile/viewer-protocol/compression` 或 `@anyfile/viewer-io`） | 统一 `isGzipMagic` / `gunzipBounded` / `gunzipPrefix` / `inflateBounded` 与带 EOCD 校验/防炸弹上限的随机访问 `openBoundedZip`，消除 `scene-3d`/`ora-krita`/`medical-volume`/`ofd`/`xps`/`iwork` 等 7+ 插件重复手写 ZIP 与 `DecompressionStream` 包装
- [ ] 中 | 推进 Manifest 驱动的插件接线与能力代码生成 | 将领域/图标/PWA 元数据收口至插件 `manifest.ts` 或 `policy.json`，扩展构建期 codegen 生成 Web 注册表、PWA 映射与更完整的 Agent `anyfile formats` 能力清单（含 `./extract`/`sql`/`renderImage`），将单插件接线从 ~10 文件降至 ~3 文件
- [ ] 中 | 建设可组合 2D Canvas / 科学查看器壳层与共享像素辅助（`@anyfile/viewer-ui` + `@anyfile/viewer-rendering`） | 提供统一主题工具栏、状态栏、可折叠元数据抽屉、缩放/适应与 `captureImage()` 钩子的 `CanvasViewerShell`，抽取 `toneMapRgba32f`/`applyChannelMode` 共享像素辅助，并在 `check:repo` 增加未知 `--viewer-*` CSS 变量检查
- [ ] 中 | 抽取 dji-osmo / gopro-max / insta360 的双轨播放与全景渲染到共享包 | DJI 与 GoPro playback 约 375 行仅 64 行不同；需人工浏览器验收三种相机样例
- [ ] 高 | 重新设计 samples 管理与展示 | 统一当前分散在格式页与 `/view` 左栏的示例文件管理与展示方式
- [x] 高 | 重构 `mesh-3d`（`.obj` / `.off` / `.gltf` / `.dae` / `.ply`）为 Worker 流式分块几何解析 | 已新增 `typed-buffers.ts`/`transfer-geometry.ts`/`mesh.worker.ts`/`mesh-client.ts`，将 OBJ/OFF/PLY 改为 2 MiB 分块流式扫描直写 `Float32Array`/`Uint32Array` 并在 Worker 解析；glTF/GLB 迁入 `mesh.worker.ts`（GLB 按 `bufferView` 范围读、外部 `.bin` 走工作区 RPC、纹理延迟至主线程解码、`Transferable` 几何回传）；DAE 在 `scene.worker.ts` 改为分块预算扫描与 `<float_array>` 流式提取 `Float32Array` + `Transferable` 几何回传；`index.ts` 直接传递 `Blob` 给 Worker 避免主线程整文件读入。新增 `mesh-parse.test.ts` 与 `mesh-client.test.ts`。提交 `agent/2026-12-08-mesh-3d-worker-streaming`
- [ ] 中 | 重构 `cad-2d`（`.dxf`）Worker 内解析为分块流式实体扫描 | DXF 字节解码已迁入 Worker，但仍整文件解码为大字符串后交 `dxf-parser` 全量建树（128 MiB）；改为 Worker 内按块流式扫描 DXF 组码与图元，降低峰值内存
- [ ] 中 | 重构 `print-3d`（`.amf` / `.3mf`）XML 解析为 Worker 流式解析 | 当前 `.amf` 与 `.3mf` 内 XML 条目在主线程全量 `DOMParser` 建树（128 MiB）；迁入 Worker 并改为流式 SAX/分块解析顶点与三角形，降低内存放大
- [ ] 中 | 重构 `har`（Web 与 Agent）为流式/分块条目索引与按需正文读取 | 当前整文件读取后全量 `JSON.parse`（128 MiB），大抓包在 Web 与 Agent 512 MiB Worker 易 OOM；改为流式扫描 `log.entries` 建轻量偏移索引，按需分片读取单条请求/响应正文
- [ ] 中 | 重构 `dev-source-map`（Web 与 Agent）为流式/分块索引与按需 `sourcesContent`/VLQ 解码 | 当前整文件 `JSON.parse` 并一次性解码全部 VLQ 映射（128 MiB）；改为流式提取 `sources`/`names` 与按需解码目标行段/源文件内容，避免 512 MiB Worker OOM
- [x] 高 | 重构二进制/图像/漫画 `./extract` 的 128–256 MiB 全量读取为范围读与按需解码 | 已重构 `photoshop`（`range-inspect.ts` 跳过 Section 5 合成图与 >32 MiB 图层通道数据，消除 `buffer.slice` 及 `Uint8ClampedArray` 重复拷贝）、`comic-book`（`readCompressedArchive` 新增 `metadataOnly` 跳过 CBR/CB7 全图解压）、`general-raster`（TGA/Netpbm `inspect`/`read` 仅读头不解码像素）、`hdr-image`（OpenEXR/Radiance HDR `inspect`/`read` 仅范围读文件头）、`modern-raster`（HEIC 范围读 `ftyp`/`meta`/`Exif` 跳过 `mdat`，JXL 渐进分块与早停）、`camera-raw`（TIFF 类 RAW 范围读 IFD 元数据免加载 LibRaw，非 TIFF 回退 LibRaw），各插件均补充范围读回归测试。提交 `agent/2026-12-07-extract-range-read`
- [x] 高 | 重构 Office 与 WASM 数据类插件（Web 与 Agent）为按需范围读/流式/Worker | `excel` 改为按实际有值单元格计数与按页读 `!data`（修复 `.xlsm` 稀疏空格式单元格误触 `resource-limit`）并将 Web 解析迁入 `excel.worker.ts`；`duckdb` Agent 新增只读 `extract-runtime.ts` 通过 `BinarySource.readSync` 范围读（上限对齐 Web 2 GiB）；`djvu` Web Worker（`FileReaderSync`）与 Agent（`source.readSync`）挂载自定义只读 Emscripten VFS 消除 `FS.writeFile` 全量拷贝；`mpp`/`visio` Web 直接传 `Blob` 给 `kernel.worker.ts` 避免主线程全量缓冲（保留 128 MiB 上限）；`legacy-office` 改为 CFBF 扇区按需 `readSync` 并将 Web 解析迁入 `legacy-office.worker.ts`；`word`/`powerpoint` Web 改为仅读 4 字节魔数后直传 `Blob`。提交 `agent/2026-12-09-office-wasm-streaming`

## 待处理建议
在每日开发 Agent的执行过程中发现的问题, 更新在这个下方, 每周会经过评估和确认后加入需求池.

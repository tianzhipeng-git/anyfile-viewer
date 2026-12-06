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
- [x] 低 | 修复 `anyfile mcp --allow-dir` 沙箱白名单失效问题 | 显式传入 `--allow-dir` 时不再隐式包含 `process.cwd()`，仅在未传 `--allow-dir` 时回退到 cwd <2026-12-01 bb0802c>
- [x] 低 | 修复 `.txt` 文件被 `excel-workbook` 误匹配 | 从 `excel-workbook` 扩展名表移除 `.txt`，纯文本交由 `ace-code-text` 统一处理；并补回归测试防止再次误匹配 <2026-12-01 69c2139>
- [x] 中 | 为 Word（`.docx`）与 PowerPoint（`.pptx`）补齐 Agent `./extract` 结构化读取 | Agent 最高频办公文档当前 `capabilities` 为空，无法直接 `read` 正文、大纲、表格、批注或幻灯片与演讲者备注，只能低效走浏览器截图 <2026-12-01 e2a6f91>
- [x] 低 | 为 `legacy-office`（`.doc` / `.ppt` / `.rtf`）补齐 Agent `./extract` 结构化读取 | 已有纯 JS 解析器，补齐 `./extract` 后 Agent 可直接读取旧版 Office 文档文本与表格，投入产出比高 <2026-12-02 51ac06b>
- [x] 中 | 修复中等大小 IFC 文件在 `anyfile inspect` 时触发 Worker 内存溢出（OOM） | 现行全量解码与逐实体参数解析在 512 MiB Worker 堆限制下易崩溃，需改为流式/低内存扫描 <2026-12-01 7a9fd8e>
- [x] 低 | 修复 `ofd` 与 `pdf` 在 512 MiB 超大文件合规守卫中的回退与挂起问题，并移除其 `oversizedGuardSkipReason` | `ofd` 在打开 ZIP 前先做有界尾部扫描校验 EOCD，缺失即按 `invalid-file` 拒绝，避免 `@zip.js/zip.js` `BlobReader` 回退全量 `file.arrayBuffer()`；`pdf` 增加有界尾部 `startxref` 校验对非 PDF 结构快速拒绝，并为 `task.destroy()` 加超时上限防止范围读挂起导致永久阻塞；两插件合规测试移除 `oversizedGuardSkipReason` 后守卫通过 <2026-12-02 0cc8e48>
- [x] 中 | 修复 8 个插件的 Web `probe()` 超额切片读取并接入 `assertProbeBoundedReads` | `dev-source-map` 扫描整文件至 128 MiB（应 `<= 256 KiB`）；`archive` 共享 `readBookZipCatalog` 目录上限 4 MiB 且 `locateEocd` 逐字节 `slice()`（影响 `comic-book`/`epub`/`fictionbook`/`iwork`/`ofd`/`xps`）；`pixelmator-pxd` 目录上限 2 MiB（均应 `<= 1 MiB`） <2026-12-02 ba4c5e1>
- [x] 中 | 修复 `svg`、`design-source`、`font` 的无界解压与解压炸弹风险 | `svg` `.svgz` 与 `font` `inflateBytes` 在字节限制前无界 `new Response(stream)` 解压（`font` 还全量 `readBlob` 64 MiB，应改为按范围读表，避免靠砍小上限拒绝 CJK 大字库）；`design-source` Figma `inflateSync` 先解压后校验，需改有界流式解压 <2026-12-02 be1a39a>
- [x] 高 | 收紧小体积 JS 文本/DOM/对象树解析器上限并迁移 `cad-2d` 解码至 Worker | `plist`（64→16 MiB）、`calendar-contacts`/`torrent`（32→16 MiB）、`fictionbook`（128→16 MiB，含 `.fb2.zip`）已收紧至 16 MiB；`cad-2d` DXF 解码迁入 Worker 零拷贝转移；其余大文件高频格式保留原上限并拆为下方独立流式/Worker 重构项 <2026-12-02 d625ff3>
- [x] 中 | 重构 `ace-code-text` 大文件打开路径为分块流式/虚拟窗口预览（不砍 256 MiB 上限） | 当前 Ace 需全量 `setValue()` 导致大文本/日志内存放大 5–10×；重构为超大文本按块流式读取与虚拟滚动（或与流式日志查看器共用内核），避免靠收紧文件上限规避 OOM <2026-12-02 ab3926a>
- [x] 低 | /Users/tianzhipeng/Desktop/anyfile-examples/tts_sample.mp3 无法打开, hex兜底了 | `browser-audio` 的 MP3 帧解析器仅识别 MPEG-1 Layer III（要求 `0xfa/0xfb` 同步字并用 MPEG-1 码率表），MPEG-2/2.5 Layer III（如该 TTS 样例为 24 kHz 单声道 64kbps）被误判为不支持而降级 hex；改为按版本选择码率表与帧长公式并补 MPEG-2/2.5 回归测试 <2026-12-02 6d36ab0>
- [x] 低 | 我们网站的feedback弹窗里加上一行提示: 大意是十分抱歉我们的服务出现问题, 没能帮到您, 站长十分乐意直接和您沟通为您提供帮助, 完全不会觉得打扰. support@anyfile.top
- [x] 低 | 在网页上加一个功能 就是当用户打开某个文件失败或者fallback到hex viewer的时候 能以某种方式提示和邀请用户进行反馈. 首先要道歉, 要真诚邀请, 反馈可以复用现有feedbakc弹窗. | 打开失败与 hex 兜底状态均向用户致歉并真诚邀请反馈，复用 FeedbackTrigger 弹窗；新增 `failureInvite`/`fallbackInvite` 双语文案 <2026-12-03 8a8ca03>
- [ ] 中 | 优化容器类插件子项流式解压与前置校验 | `ml-weights`（Safetensors/GGUF 改为流式/分片解析张量头而非整块读入）、`iwork`（补充流式解压上限防炸弹）、`ofd`/`xps`（XML part 按需/流式解析）、`scientific-data`（MAT v4/v5 改为范围读头）、`mind-map`（`.mm` 前置大小校验）、`sqlite`（无 `filePath` 回退路径补充流式/分片校验）；不通过简单砍小正常大文件上限降低能力
- [ ] 中 | 补齐 Excel、Word、PowerPoint、Legacy Office 等插件按 `target` 渲染支持 | 当前 Excel 等插件 `render --target` 仅返回 `targetIgnored: true`，需让按 sheet/页/幻灯片渲染生效并在 `inspect` 明确可渲染目标
- [ ] 中 | 新增邮件查看器（`.eml` / `.msg`） | 解析 RFC 5322 MIME 与 Outlook CFBF `.msg`，展示安全清理正文与附件清单；无 Outlook 打开 `.msg` 搜索痛点极强，邮件高度隐私敏感不愿上传
- [ ] 中 | 新增 Microsoft Access 数据库查看器（`.mdb` / `.accdb`） | `open mdb/accdb online` 与 macOS 查看 Access 搜索痛点极强（Mac/Linux 无原生软件，数据库高度机密）；支持表结构与分页数据查看
- [ ] 中 | `archive-metadata-viewer` 补齐 `.7z` 归档目录查看 | macOS 与浏览器原生打不开 `.7z`，搜索需求高；同时完善 Agent 对 `.7z` 归档列表的读取能力
- [ ] 中 | 新增 JPEG 2000 图像支持（`.jp2` / `.j2k` / `.jpx`） | 标准 JP2 图像当前降级为 hex viewer；GIS、医学影像与档案数字化高频使用，非 Safari 浏览器原生不支持
- [ ] 中 | 新增网络抓包查看器（`.pcap` / `.pcapng`） | 解析包头与常见 TCP/UDP/DNS/HTTP 摘要、筛选与载荷检查；排查问题常需安装 Wireshark，流量数据极度敏感不愿上传
- [ ] 中 | 新增地理轨迹与矢量数据查看器（`.geojson` / `.gpx` / `.kml` / `.shp`） | 纯本地 2D 坐标投影与属性表展示（不请求在线地图瓦片）；替代 QGIS / Google Earth，符合 `选格式.md` 地理数据免上传场景
- [x] 低 | `ffmpeg-video` 补齐 `.flv`（Flash Video）播放 | `docs/domains/videos.md` 未实施项；补齐后可免装桌面播放器直接查看旧视频
- [x] 低 | 新增 OpenRaster / Krita 分层设计图预览（`.ora` / `.kra`） | `docs/domains/images.md` 未实施项；可免装 Krita/GIMP 预览合成图与图层树 | 新增 `ora-krita` 插件：只读 ZIP 容器解析 `stack.xml`（OpenRaster）与 `maindoc.xml`（Krita）图层树，展示已保存合成图并回退缩略图；不重新合成层内像素 <2026-12-05>
- [x] 低 | 为 `mobi`（`.mobi` / `.azw3`）补齐 Agent `./extract` 结构化读取 | 复用同源 libmobi WASM 一次性解码，按 OPF/NCX 整理章节，输出 `inspect` 元数据与逐章 Markdown，覆盖 MOBI7/KF8/联合/PalmDOC <2026-12-04>
- [ ] 中 | 支持文件内跨 target 全文关键字搜索 | 当前 `--filter` 仅限单 target，面对多页 PDF、多 sheet Excel 或多文件夹 PST 需逐个轮询，跨 target 搜索可大幅减少 Agent 轮次与 token
- [ ] 中 | 为表格类文件（Excel / CSV / TSV）增加只读筛选与列投影/查询能力 | 大型表格仅靠分页 Markdown 读取极易触发字节截断，补齐只读筛选或 SQL 查询可大幅提升 Agent 数据分析效率
- [ ] 中 | 为 CAD / 3D 插件（DXF / DWG / STEP / 网格 / 点云）补齐结构化 `./extract` | Agent 处理工程图纸与模型时除截图外，常需直接读取图层、文字标注、装配树、包围盒与网格统计
- [ ] 中 | 为音视频插件补齐容器元数据与内嵌字幕 `./extract` | 目前音视频插件均无 `./extract`，Agent 无法低成本获取时长、编码、音轨/字幕轨清单或内嵌文本字幕
- [x] 低 | CLI 增加 `--json` 结构化输出、`anyfile doctor` 环境诊断与 `anyfile formats` 能力查询 | `read`/`query` 加 `--json` 将 `content`/`pluginId`/`contentType`/`truncated`/`nextCursor` 合并为单个 stdout JSON；新增 `anyfile formats [--json]` 列出插件与扩展名、`anyfile doctor [--json]` 报告 Node/Chromium/缓存状态 <2026-12-05>
- [x] 低 | MCP 支持 `--allow-dir` 目录文件列表发现与批量 `inspect` | 新增 `list_directory` 工具枚举允许根内目录条目（文件含大小，跳过逃逸软链）；`inspect_file` 新增 `paths` 数组批量识别，逐路径返回结果或内联错误；无 shell 的 MCP 客户端可先枚举再批量识别
- [x] 低 | 精简 Agent 侧 DuckDB 运行时资产清单 | `policy.json` 新增 `agentAssetPatterns` 仅保留 `duckdb-eh.wasm`，`generate-vendor-plugins.mjs` 优先采用该子集，Agent `cache add` 不再下载 MVP wasm 与两个浏览器 Worker（约省 40 MiB）；Web 侧 `assetPatterns`/冷启动集合不变；补 `vendor-cache.test.ts` 断言
- [x] 高 | 实现归档与邮件内嵌文件的按需预览与 Agent 递归直读 | 协议新增 `openNestedFile` 与 `openEntry`；Web `ViewerHost` 支持多层内嵌预览栈与面包屑返回，`archive` 未加密条目与 `pst` 附件支持按需解压复用查看器；Agent CLI（`--entry` 可重复）/MCP（`entry`/`entries`）与 `RenderAssetServer` 支持归档与邮件附件递归直读、查询与渲染（含 4 层深度与 64 MiB 有界保护）
- [x] 高 | 新增通用 3D 场景与高斯泼溅查看器（`.usdz` / `.usd` / `.usdc` / `.splat` / `.spz`） | 新增 `scene-3d` 插件：Worker 内解包有界 USDZ 并解析 ASCII USDA / 二进制 Crate USDC（零外链纹理与 64 Mi 像素预算）及标准 `.splat` / Niantic `.spz` v1–v3，接入 `@anyfile/rendering-3d` 交互 3D 视口（含 WebGL2 实例化高斯椭球与 O(N) 深度排序）与 Agent `./extract` <2026-12-06>
- [ ] 高 | 新增 GB 级超大日志与结构化文本流式查看器 | 排查故障时打开数 GB `.log`/`.jsonl`/`.csv` 极易卡死浏览器与普通编辑器，且日志含敏感业务数据不能上传；需秒开、虚拟滚动、流式正则搜索过滤与日志级别高亮; 但是有个问题：插件探测能否自动把超大文件路由到这个插件;
- [ ] 高 | 新增 CorelDRAW 矢量文件查看器（`.cdr`） | 印刷/设计行业搜 `open cdr without coreldraw` 痛点极强（软件昂贵且偏 Windows，设计稿涉密）；需渲染矢量页
- [x] 高 | 新增 GPU 纹理查看器（`.dds` / `.ktx` / `.ktx2`） | 新增 `gpu-texture` 插件，纯 TS Worker 按需分片解码 DDS（DX9/DX10）、KTX 1.1 与 KTX 2.0（含 Zstd/ZLIB 超压缩），支持 BC1–BC7/ETC2/EAC 及未压缩 LDR/HDR 格式、Mipmap 切换、立方体贴图与 4×3 展开图、通道分离/法线重建、HDR 曝光调节及 Agent `./extract`（含纯像素 `renderImage`）；BasisLZ/UASTC/ASTC/PVRTC 降级为元数据预览 <2026-12-05>
- [x] 高 | 新增医学/科学体数据查看器（`.nii` / `.nii.gz` / `.nrrd`） | 新增 `medical-volume` 插件，纯 TS 解析 NIfTI-1/2（含 `.nii.gz` 有界流式解压）与 NRRD/NHDR（raw/gzip/ascii），提供同步三视图 MPR、十字线、窗宽窗位/预设、伪彩、4D 时相、物理坐标读数及 Agent `./extract`（含纯像素 `renderImage`） <2026-12-04>
- [ ] 高 | 实现本地分屏文件对比（Side-by-Side Diff） | 法务/财务/研发/设计师高频需免上传对比两份敏感文件（PDF/DOCX 文档、表格、图片/PSD 卷帘与像素差值、代码/JSON）；跨插件复用现有渲染器，打造强差异化平台能力
- [ ] 低 | 在仓库与网站增加可检索的支持格式与能力清单 | 自动汇总全站支持的扩展名与 Web/Agent 能力矩阵，便于用户和 Agent 检索
- [x] 低 | 修复 `scripts/check-repo.mjs` 中 `PROBE_BROWSER_GLOBALS` 误匹配字符串字面量 | 检查 `probe.ts` 时忽略字符串字面量，避免检查 `"document.json"` 等条目名触发误报
- [x] 低 | 校准开发者与数据类格式页的 `typicalLevel` 支持等级 | 按实际 `probe()` 与 `docs/domains/developer.md` 矩阵统一：`wasm` 5→2、`npz` 5→2、`har`/`torrent` 5→2（仅结构化元数据，无内容 probe）、`map` 5→3、`npy` 5→3（`possibleLevels` [1,3]，object dtype 降至 1）、`safetensors`/`gguf` 4→3、`duckdb` 5→3；等级降至 2 的格式补 `alternatives`（wasm-tools / NumPy / DevTools Network / qBittorrent） <2026-12-04>
- [ ] 低 | 为缺少真实样例的插件补 `examples/`，逐个移出 check-repo 的 PLUGINS_WITHOUT_SAMPLES | 先做 code、sqlite、hex、dev-wasm 等易获得样例的
- [ ] 低 | 为 `ffmpeg-video` / `ffmpeg-audio` 补齐站点插件页与格式页，并移出 `scripts/check-repo.mjs` 的 UNPUBLISHED_PLUGINS | 两个回退插件当前仅注册未发布站点页面，补齐后完善插件目录与格式覆盖统计
- [ ] 中 | 抽取 dji-osmo / gopro-max / insta360 的双轨播放与全景渲染到共享包 | DJI 与 GoPro playback 约 375 行仅 64 行不同；需人工浏览器验收三种相机样例
- [ ] 高 | 重新设计 samples 管理与展示 | 统一当前分散在格式页与 `/view` 左栏的示例文件管理与展示方式
- [ ] 高 | 重构 `mesh-3d`（`.obj` / `.off` / `.gltf` / `.dae` / `.ply`）为 Worker 流式分块几何解析 | 当前文本/JSON/XML 网格在主线程整文件解码与构建（`.obj` 256 MiB / 其余 128 MiB）；迁入 Worker 并改分块流式扫描写入 TypedArray，保持大文件可用且不阻塞主线程
- [ ] 中 | 重构 `cad-2d`（`.dxf`）Worker 内解析为分块流式实体扫描 | DXF 字节解码已迁入 Worker，但仍整文件解码为大字符串后交 `dxf-parser` 全量建树（128 MiB）；改为 Worker 内按块流式扫描 DXF 组码与图元，降低峰值内存
- [ ] 中 | 重构 `print-3d`（`.amf` / `.3mf`）XML 解析为 Worker 流式解析 | 当前 `.amf` 与 `.3mf` 内 XML 条目在主线程全量 `DOMParser` 建树（128 MiB）；迁入 Worker 并改为流式 SAX/分块解析顶点与三角形，降低内存放大
- [ ] 中 | 重构 `har`（Web 与 Agent）为流式/分块条目索引与按需正文读取 | 当前整文件读取后全量 `JSON.parse`（128 MiB），大抓包在 Web 与 Agent 512 MiB Worker 易 OOM；改为流式扫描 `log.entries` 建轻量偏移索引，按需分片读取单条请求/响应正文
- [ ] 中 | 重构 `dev-source-map`（Web 与 Agent）为流式/分块索引与按需 `sourcesContent`/VLQ 解码 | 当前整文件 `JSON.parse` 并一次性解码全部 VLQ 映射（128 MiB）；改为流式提取 `sources`/`names` 与按需解码目标行段/源文件内容，避免 512 MiB Worker OOM
- [ ] 高 | 重构二进制/图像/漫画 `./extract` 的 128–256 MiB 全量读取为范围读与按需解码 | 覆盖 `photoshop`（256 MiB + 重复 `buffer.slice`）、`camera-raw`/`hdr-image`/`general-raster`（TGA/Netpbm 256 MiB）、`modern-raster`（HEIC 128 / JXL 256 MiB）、`comic-book`（CBR/CB7 128 MiB 且 `inspect` 解压全图）；改为范围读元数据与按需解码/流式解压，不通过砍小文件上限来拒读大文件
- [ ] 高 | 重构 Office 与 WASM 数据类插件（Web 与 Agent）为按需范围读/流式/Worker | 覆盖 `excel`（128 MiB 全量 `xlsx.read`）、`duckdb`（128 MiB 内存注册→优先 `filePath`）、`djvu`/`mpp`/`visio`（128 MiB WASM 全量缓冲→`readSync`/`mountEmscripten`）及 Web 侧 `word`/`powerpoint`/`legacy-office`（128 MiB 主线程全量读→按需读 part/Worker）；暂无法流式化的保留大上限并按需加大内存预算，禁止硬砍至 16–32 MiB

## 待处理建议
在每日开发 Agent的执行过程中发现的问题, 更新在这个下方, 每周会经过评估和确认后加入需求池.

- [ ] 中 | 让 Agent 宿主的 DuckDB 侧也支持 Parquet / JSON | Web 侧联网从 R2/同源 `custom_extension_repository` 动态 `LOAD parquet`，但 Agent 必须离线，而 `public/vendor/duckdb/1.32.0/extensions/` 不存在，`tryLoadVendorExtension`（`viewer/plugins/duckdb/src/extract-engine.ts`）静默失败 → `read_parquet` 报扩展缺失，提取返回 `runtime-unavailable`。建议在 `prepare-duckdb-assets.mjs` 构建时下载 `v1.4.3 wasm_eh` 的 `parquet.duckdb_extension.wasm`（约 2.9 MiB，单文件超 2 MiB 入库上限，只能下载式准备并写 `vendor/manifest.json` 的 sha256/bytes 校验）及可选 `json.duckdb_extension.wasm`（约 0.78 MiB），并在 `viewer/plugins/duckdb/policy.json` 的 runtimeSet 纳入 extensions pattern；现有加载通路可复用。
- [ ] 低 | 修复 `pst` 4K 压缩数据块的无界 `new Response(stream).arrayBuffer()` 解压 | `viewer/plugins/pst/src/ndb.ts` 中 `inflate(bytes, expected)` 先全量 `new Response(stream).arrayBuffer()` 解压再校验 `out.length !== expected`，存在解压炸弹风险；可直接改用 `@anyfile/viewer-protocol` 的 `readStreamBounded(stream, expected)` 并在超限时立即中止。

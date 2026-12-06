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
- [ ] 低 | 修复 `pst` 4K 压缩数据块的无界 `new Response(stream).arrayBuffer()` 解压 | `viewer/plugins/pst/src/ndb.ts` 中 `inflate(bytes, expected)` 先全量 `new Response(stream).arrayBuffer()` 解压再校验 `out.length !== expected`，存在解压炸弹风险；改用 `@anyfile/viewer-protocol` 的 `readStreamBounded(stream, expected)` 并在超限时立即中止
- [ ] 中 | 优化容器类插件子项流式解压与前置校验 | `ml-weights`（Safetensors/GGUF 改为流式/分片解析张量头而非整块读入）、`iwork`（补充流式解压上限防炸弹）、`ofd`/`xps`（XML part 按需/流式解析）、`scientific-data`（MAT v4/v5 改为范围读头）、`mind-map`（`.mm` 前置大小校验）、`sqlite`（无 `filePath` 回退路径补充流式/分片校验）；不通过简单砍小正常大文件上限降低能力
- [ ] 中 | 让 Agent 宿主的 DuckDB 侧也支持 Parquet / JSON | Web 侧联网从 R2/同源 `custom_extension_repository` 动态 `LOAD parquet`，但 Agent 必须离线且 `public/vendor/duckdb/1.32.0/extensions/` 不存在导致 `read_parquet` 报 `runtime-unavailable`；在 `prepare-duckdb-assets.mjs` 下载 `v1.4.3 wasm_eh` 的 `parquet.duckdb_extension.wasm`（约 2.9 MiB，写 `vendor/manifest.json` 校验）及可选 `json.duckdb_extension.wasm`（约 0.78 MiB），并在 `viewer/plugins/duckdb/policy.json` 纳入 extensions pattern
- [ ] 中 | 补齐 Excel、Word、PowerPoint、Legacy Office 等插件按 `target` 渲染支持 | 当前 Excel 等插件 `render --target` 仅返回 `targetIgnored: true`，需让按 sheet/页/幻灯片渲染生效并在 `inspect` 明确可渲染目标
- [ ] 中 | 新增邮件查看器（`.eml` / `.msg`） | 解析 RFC 5322 MIME 与 Outlook CFBF `.msg`，展示安全清理正文与附件清单；无 Outlook 打开 `.msg` 搜索痛点极强，邮件高度隐私敏感不愿上传
- [ ] 中 | 新增 Microsoft Access 数据库查看器（`.mdb` / `.accdb`） | `open mdb/accdb online` 与 macOS 查看 Access 搜索痛点极强（Mac/Linux 无原生软件，数据库高度机密）；支持表结构与分页数据查看
- [ ] 中 | `archive-metadata-viewer` 补齐 `.7z` 归档目录查看 | macOS 与浏览器原生打不开 `.7z`，搜索需求高；同时完善 Agent 对 `.7z` 归档列表的读取能力
- [ ] 中 | 新增 JPEG 2000 图像支持（`.jp2` / `.j2k` / `.jpx`） | 标准 JP2 图像当前降级为 hex viewer；GIS、医学影像与档案数字化高频使用，非 Safari 浏览器原生不支持
- [ ] 中 | 新增网络抓包查看器（`.pcap` / `.pcapng`） | 解析包头与常见 TCP/UDP/DNS/HTTP 摘要、筛选与载荷检查；排查问题常需安装 Wireshark，流量数据极度敏感不愿上传
- [ ] 中 | 新增地理轨迹与矢量数据查看器（`.geojson` / `.gpx` / `.kml` / `.shp`） | 纯本地 2D 坐标投影与属性表展示（不请求在线地图瓦片）；替代 QGIS / Google Earth，符合 `选格式.md` 地理数据免上传场景
- [ ] 中 | 支持文件内跨 target 全文关键字搜索 | 当前 `--filter` 仅限单 target，面对多页 PDF、多 sheet Excel 或多文件夹 PST 需逐个轮询，跨 target 搜索可大幅减少 Agent 轮次与 token
- [ ] 中 | 为表格类文件（Excel / CSV / TSV）增加只读筛选与列投影/查询能力 | 大型表格仅靠分页 Markdown 读取极易触发字节截断，补齐只读筛选或 SQL 查询可大幅提升 Agent 数据分析效率
- [ ] 中 | 为 CAD / 3D 插件（DXF / DWG / STEP / 网格 / 点云）补齐结构化 `./extract` | Agent 处理工程图纸与模型时除截图外，常需直接读取图层、文字标注、装配树、包围盒与网格统计
- [ ] 中 | 为音视频插件补齐容器元数据与内嵌字幕 `./extract` | 目前音视频插件均无 `./extract`，Agent 无法低成本获取时长、编码、音轨/字幕轨清单或内嵌文本字幕
- [ ] 高 | 新增 GB 级超大日志与结构化文本流式查看器 | 排查故障时打开数 GB `.log`/`.jsonl`/`.csv` 极易卡死浏览器与普通编辑器，且日志含敏感业务数据不能上传；需秒开、虚拟滚动、流式正则搜索过滤与日志级别高亮; 但是有个问题：插件探测能否自动把超大文件路由到这个插件;
- [ ] 高 | 新增 CorelDRAW 矢量文件查看器（`.cdr`） | 印刷/设计行业搜 `open cdr without coreldraw` 痛点极强（软件昂贵且偏 Windows，设计稿涉密）；需渲染矢量页
- [ ] 高 | 实现本地分屏文件对比（Side-by-Side Diff） | 法务/财务/研发/设计师高频需免上传对比两份敏感文件（PDF/DOCX 文档、表格、图片/PSD 卷帘与像素差值、代码/JSON）；跨插件复用现有渲染器，打造强差异化平台能力
- [ ] 低 | 在仓库与网站增加可检索的支持格式与能力清单 | 自动汇总全站支持的扩展名与 Web/Agent 能力矩阵，便于用户和 Agent 检索
- [ ] 低 | 为缺少真实样例的插件补 `examples/`，逐个移出 check-repo 的 PLUGINS_WITHOUT_SAMPLES | 先做 code、sqlite、hex、dev-wasm 等易获得样例的
- [ ] 低 | 为 `ffmpeg-video` / `ffmpeg-audio` 补齐站点插件页与格式页，并移出 `scripts/check-repo.mjs` 的 UNPUBLISHED_PLUGINS | 两个回退插件当前仅注册未发布站点页面，补齐后完善插件目录与格式覆盖统计
- [ ] 低 | 在 `@anyfile/runtime-assets` 新增一次性 Worker 执行器（`runWorkerTask`）并明确默认 Worker / `./extract` 规范 | 封装一次性请求、超时、`AbortSignal` 与 `ViewerError` 还原，替代 `scene-3d` 手写封装并迁移 `medical-volume` 大体数据解码至 Worker；在 `docs/plugin-development.md` 明确 Worker 与 `./extract` 的默认要求
- [ ] 中 | 抽取共享有界 ZIP 与压缩原语（`@anyfile/viewer-protocol/compression` 或 `@anyfile/viewer-io`） | 统一 `isGzipMagic` / `gunzipBounded` / `gunzipPrefix` / `inflateBounded` 与带 EOCD 校验/防炸弹上限的随机访问 `openBoundedZip`，消除 `scene-3d`/`ora-krita`/`medical-volume`/`ofd`/`xps`/`iwork` 等 7+ 插件重复手写 ZIP 与 `DecompressionStream` 包装
- [ ] 中 | 推进 Manifest 驱动的插件接线与能力代码生成 | 将领域/图标/PWA 元数据收口至插件 `manifest.ts` 或 `policy.json`，扩展构建期 codegen 生成 Web 注册表、PWA 映射与更完整的 Agent `anyfile formats` 能力清单（含 `./extract`/`sql`/`renderImage`），将单插件接线从 ~10 文件降至 ~3 文件
- [ ] 中 | 建设可组合 2D Canvas / 科学查看器壳层与共享像素辅助（`@anyfile/viewer-ui` + `@anyfile/viewer-rendering`） | 提供统一主题工具栏、状态栏、可折叠元数据抽屉、缩放/适应与 `captureImage()` 钩子的 `CanvasViewerShell`，抽取 `toneMapRgba32f`/`applyChannelMode` 共享像素辅助，并在 `check:repo` 增加未知 `--viewer-*` CSS 变量检查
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
- 想要重新设计网站顶部导航和一些页面, 那些格式类别可以不放在上面, 而是将系统的一些能力放在上面 比如 Integrations, AI Agent, Install App, Feedback之类的, 但是这些名字和页面内容也可以优化一下; 
  另外首页第一个section的这些
  ```
    FREE ONLINE FILE VIEWER
    
    Open files online without uploading.
    Use a fast, private viewer for supported images, documents, media, code and data. It is free, and your files stay on your device.
    
    Local processing · No account · Free to use
    
    Received a file you cannot open? Start with its format.
  ```
  有点太多 太乱了. 
  另外是否加一个section专门介绍Agent接入?
- 弄一个所有格式的清单页 便于搜索?

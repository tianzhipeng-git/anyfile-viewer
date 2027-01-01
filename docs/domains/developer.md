# 开发者产物查看架构及支持矩阵

本文件记录非源代码开发者二进制与诊断产物的分族原则、安全边界、当前支持矩阵及未实现候选。各插件实现与测试命令见对应 `viewer/plugins/*/README.md`。

## 1. 分族与安全原则

- **按底层二进制结构分族，不按语言堆插件**：JAR/WAR/EAR/Wheel/NuGet/egg/pyz/jmod/tgz/crate 等打包格式统一留在 `archive-metadata-viewer`（等级 2，仅列容器目录，不解析生态专属清单语义）。
- **零执行、零反序列化、零联网**：绝不执行 JAR/class/assembly/EXE/DLL/PHAR stub；绝不实例化 WASM；绝不调用 Pickle 反序列化（`objects.npy` 保持等级 1）；绝不请求 source map 中的远程 URL；截断或脱敏敏感本地路径；所有偏移/计数/字符串分配前校验整数溢出与边界。
- **共享基础层**：`@anyfile/dev-binary-core` 提供无 DOM 的可取消 range read、边界校验、端序读写与 ULEB/SLEB128 游标；仅在存在第二个稳定调用方时提取共享层。
- **同扩展名探测规则**：`.obj`（COFF 原生二进制 vs Wavefront 3D 网格）、`.node`/`.o`（ELF/PE/Mach-O 魔数区分）、`.db`（SQLite 魔数 vs Hex 兜底）；v1 协议不对无扩展名 Unix 二进制做 `"*"` 全局嗅探。

## 2. 当前支持矩阵

| 格式 | 插件 | 等级 | 状态 | 能力与边界 |
|---|---|---:|---|---|
| ZIP 及派生包（`.zip` `.jar` `.war` `.ear` `.whl` `.nupkg` `.snupkg` `.egg` `.pyz` `.pyzw`） | `archive-metadata-viewer` | 2 | verified | 有界中央目录清单；不执行包内脚本；路径穿越仅作文本标记 |
| TAR / `.tar.gz` / `.tar.bz2` / `.tar.xz` / `.tar.zst` / `.tgz` / `.tbz2` / `.txz` / `.tzst` / `.crate` / JMOD / RAR 4–5 / 7z (`.7z` `.cb7`) | `archive-metadata-viewer` | 2 | verified | gzip/bzip2/xz/zstd + TAR 顺序解压至目录末尾（受输出与压缩比上限约束）；RAR 覆盖 SFX/加密头/CRC 校验；7z 复用同源 libarchive+liblzma WASM 读取目录与有界成员提取 |
| 单流压缩（`.gz` `.xz` `.zst` `.bz2` `.lz4` `.zlib` `.deflate` `.br`） | `archive-metadata-viewer` | 1 | verified | 容器/流头检查，裸流仅展示可诚实取得的字段 |
| ISO 9660 光盘镜像（`.iso`） | `iso-image` | 4 | implemented | 按扇区 `slice`/`read` 读取卷描述符与目录记录（Joliet SVD 优先，保留原始大小写）；卷标、块布局与可筛选目录树；`./extract` 经 `openEntry` 按路径按需读取单个文件字节；仅 ISO 9660，不展开 UDF/多会话/加密镜像 |
| BSON / CBOR / MessagePack（`.bson` `.cbor` `.msgpack` `.mpk`） | `self-describing-binary` | 4 | implemented | 纯 JS 解码器还原为可展开树（映射/数组/整数/浮点/字符串/二进制/时间戳/布尔/空值）；BSON 按长度前缀文档校验，CBOR/MessagePack 按扩展名与前导字节识别；深度 2048、值 50 万、文件 64 MiB 上限；只读不写回 |
| NumPy NPY（非 object）/ NPZ | `dev-array-viewer` | 2–3 | verified | 分页数值/布尔/字符串/Unicode/复数/结构化数组；NPZ stored 走 range read、DEFLATE 流式解至选中页；object dtype 降级为等级 1 且不读 Pickle |
| WebAssembly (`.wasm`) | `dev-wasm-viewer` | 2 | verified | 标准段、type/import/function/memory/export/start/custom 与 code 体大小统计；不实例化 |
| Source Map (`.map`) | `dev-source-map-viewer` | 3 | verified | ECMA-426 普通与 indexed map、内嵌源码、ignore list 与位置查询；禁止加载外部 URL |
| Jupyter Notebook (`.ipynb`) | `jupyter-notebook` | 3 | verified | 按单元格展示 Markdown/代码/输出（stream、execute_result、display_data、error）及内嵌输出图片（PNG/JPEG 与经安全清理的 SVG）；`./extract` 提供 `cells` 表、`cell:<n>`/`image:<n>` 目标、`openEntry` 字节提取与 PNG/JPEG `renderImage`；不执行任何代码或 HTML |
| ELF / PE-COFF / Mach-O & Fat / Unix Archive (`.elf` `.so` `.o` `.out` `.exe` `.dll` `.obj` `.dylib` `.bundle` `.node` `.a` `.lib` `.rlib`) | `dev-native-binary-viewer` | 1 | verified | 头部、节/段表、动态依赖、导入导出、Universal Fat 切片、UUID/Build-ID/CodeView PDB、符号摘要与 `.a`/`.rlib` 成员嗅探 |
| SPSS / Stata / SAS 数据集（`.sav` `.zsav` `.por` `.dta` `.sas7bdat` `.xpt`） | `statistical-data` | 3–4 | verified | 自建 ReadStat WASM 于 Worker 按需读文件；变量/值标签/缺失值/日期格式化、行与列窗口分页；`./extract` 支持 `data`/`variables`/`value_labels` 只读 SQL `query`；不读 `.sas7bcat` |
| 科学多维数据容器（`.h5` `.hdf5` `.nc` `.nc4` `.mat`） | `scientific-data` | 3–4 | implemented | HDF5/NetCDF-4/MATLAB v7.3 经 `h5wasm` Worker + `WORKERFS` 按需读取，NetCDF Classic/64-bit/CDF-5 与 MATLAB Level 4/5 纯 TS 按需切片；分组树、属性元数据、N 维切片分页表与 2D 热力图预览 |
| DuckDB (`.duckdb` `.ddb`) | `duckdb-data` | 3 | verified | 只读表结构、分页查询与 Web 端只读 SQL 查询控制台，有界 probe |
| Safetensors / GGUF 模型权重 (`.safetensors` `.gguf`) | `ml-weights` | 3 | implemented | 仅读文件头展示架构、参数量、量化类型、元数据与张量表（GGUF v2–v3 上限 200 MiB，safetensors 头部上限 100 MiB），不加载张量本体 |
| Apple 属性列表 (`.plist`) | `apple-plist` | 3 | verified | 自研二进制 `bplist00`（trailer+对象表）与 XML 分词器解码为可展开树；字典/数组/字符串/整数/实数/布尔/日期/data/UID；深度 2048、对象 50 万、文件 64 MiB 上限，只读不写回 |
| Outlook 邮箱归档（`.pst` `.ost`） | `outlook-pst` | 3 | verified | 自研 MS-PST NDB/LTP/消息层，`Blob.slice` 随机读取索引页与数据块；ANSI/Unicode/2013+ 4K 压缩 OST；文件夹树、内容表分页、正文（HTML 沙箱 + 远程引用拦截 / LZFu RTF / 纯文本）、收件人、邮件头与附件保存；不支持 cyclic 加密，日历/联系人仅通用字段，ANSI 待真实样例验证 |
| Python pickle / PyTorch 检查点（`.pkl` `.pickle` `.pt` `.pth`） | `pickle-inspector` | 2 | verified | 只读 pickle 协议 0–5 操作码流与 `GLOBAL`/`STACK_GLOBAL` 全局引用并标记可疑名；PyTorch ZIP 检查点读 `data.pkl` 与归档条目、统计张量重建调用；不执行、不重建对象；256 MiB / 20,000 操作码上限 |
| Minidump 崩溃转储（`.dmp` `.mdmp`） | `minidump` | 3 | implemented | 自研 MDMP 解析器按字节范围读取流目录与 ThreadList/ModuleList/Exception/SystemInfo/MiscInfo/MemoryList/MemoryInfoList 诊断流：异常、线程、模块、已捕获内存范围、系统与进程摘要及流目录；单流上限 4 MiB、输入上限 512 MiB；不解析符号、不还原调用栈，不支持内核转储与全内存转储 |

## 3. 未实现候选族

- **托管运行时产物**：JVM `.class`（`dev-jvm-viewer`）、.NET CLI `.dll`/`.exe`（`dev-dotnet-viewer`，与原生 PE 共存探测）。
- **安全序列化检查**：Java 序列化 `.ser`（只解析 opcode/token 与危险引用，绝不构造对象）。
- **性能与内存诊断**：Chrome/Node `.cpuprofile` / `.heapsnapshot`、Go `.pprof`、JVM `.jfr` / `.hprof`。
- **其他工具链产物**：CPython `.pyc`、PHP `.phar`、PostgreSQL custom dump、LLVM `.bc`、MSF/Portable `.pdb`。

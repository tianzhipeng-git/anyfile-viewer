# Insta360 全景查看器 (`insta360`)

面向 Insta360 全景相机媒体（`.insp`、`.jpg`、`.jpeg`、`.dng`、`.lrv`、`.insv`）提供本地全景查看，已验证 X3、One RS、X4、X5、X6 布局并兼容其他机型的标准双鱼眼变体与等距柱状全景 JPEG。

## 基本介绍

- **插件 ID**：`insta360`
- **格式入口**：`.insp`、`.jpg`、`.jpeg`、`.dng`、`.lrv`、`.insv`
- **能力**：INSP 双鱼眼照片、Insta360 等距柱状全景 JPEG、LRV 代理视频、INSV 单文件双轨或配对视频，以及已识别布局的 DNG 全景。
- **数据处理**：文件在浏览器本地只读处理，不上传。

## 实现原理

1. 有界探测按顶层 ISO BMFF box 顺序定位 `moov`（兼容任意盒顺序、`qt  ` 容器与大文件 `>16 MiB` `moov` 稀疏轨头读取，跳过 `stsz`/`co64` 采样表），并在 `probe` 与 `open` 之间按 `File` 实例复用检查结果，避免重复扫描。INSP 覆盖 Exif `Make` 为 `Arashi Vision` 且宽高为 `2:1` 并排双鱼眼（单镜头高 512–8192 px）的 JPEG 照片；`.jpg`/`.jpeg` 仅接管带 `GPano:ProjectionType=equirectangular`、`UsePanoramaViewer=True` 且全全景尺寸与 2:1 画面一致的 Insta360 等距柱状全景（`Make=Arashi Vision`，型号为 `[Insta360 Camera]` 或 `Insta360 <机型>`）；LRV 与 `.insv` 按容器轨几何布局探测（2:1 单轨 `sbs`、单轨正方形 `paired-files`、双轨正方形 `dual-track`；`.lrv` 支持 `sbs` 与 `dual-track`，`paired-files` 仅限 `.insv`，单镜头高 256–4096 px，AVC/H.264 或 HEVC/H.265，兼容无音轨/非 AAC/多音轨），已知分辨率优先匹配 X3/X4/One RS 机型常量，其余通过文件尾元数据或通用机型识别。
2. INSV 配对覆盖标准 `VID_YYYYMMDD_HHMMSS_00|10_<num>.insv`（含前后缀与副本后缀）及保留 `_00`/`_10` 镜头标识的改名文件（通过 `WorkspaceReader` 关联，`_00` 作音频主时钟、`_10` 静音，取较短时长，`0.97/1.03` 倍速纠偏与 >180 ms 硬同步，缺配对返回 `missing-related-file`），以及单文件双轨正方形 AVC/HEVC 布局（优先选 AAC 音轨，无音轨或音轨不可解码时自动静音播放）。
3. 单文件双轨视频优先使用 Mediabunny + WebCodecs + Web Audio 播放（音视频首帧并行解码）；单轨 2:1 `sbs` 视频优先使用浏览器 `<video>`。双轨与 `<video>` 首帧打开均设有 20 s 有界超时，避免超大文件无限挂起并及时释放资源返回 `resource-limit`。浏览器无法原生解码且支持跨源隔离时，3840² HEVC + AAC 双轨回退到共享 `@anyfile/ffmpeg-playback` 的 `openPanorama` 软件路径（双 1920² BT.709 I420），单轨 `sbs`（≤1920×1080、≤1 音轨）回退到 `@anyfile/ffmpeg-playback` 常规软件路径（原生分辨率，兼容无音轨）；若软件回退不适用或仍不可用，优先降级为内嵌 1280×640 I420 静态 360° 预览，无内嵌帧时降级展示解析到的文件与轨道信息面板。
4. 投影模型使用等距鱼眼（X3 照片 `thetaMax=98.5°` / 视频 `95.75°`、`blend=8°`）；X4/X5 读取文件尾部 protobuf `offset_v3` MEI 逐镜头标定，X6 使用机型常量。支持方向键环顾、`+`/`-` 调 FOV、`0` 重置、空格播放/暂停。
5. DNG 覆盖 X3 2976×5952 上下布局和 X6 15520×7760 并排布局；X6 的 31 条 Adobe Deflate 条带在专用 Worker 中解码为 2×2 CFA 半分辨率预览（绕过 LibRaw 64 MP 限制）。等距柱状全景 JPEG 直接作为单张全景纹理渲染，不拆分双鱼眼，并按 GPU 纹理上限降采样（≤8192 px 宽）。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/browser-video-viewer` | 复用 ISO BMFF / WebM 容器检查 |
| `@anyfile/ffmpeg-playback` | 双轨 HEVC 的软件回退解码（`openPanorama`） |
| `@anyfile/raw-decoder` | 共享 LibRaw WASM 解码与 RAW 预览 |
| `@anyfile/viewer-protocol` | 插件协议、错误类型与本地化辅助 |
| `@anyfile/viewer-rendering` | 共享图片、音频或全景视口与资源管理 |
| `mediabunny@1.55.3` | 媒体容器读取、轨道访问与解码接口 |

RAW、Mediabunny 与 FFmpeg 回退均随实际格式路径按需加载。

## 已知限制

- WebCodecs 或原生 `<video>` 不可用时，软件回退需要跨源隔离与 `SharedArrayBuffer` 且不保证实时播放；若解码环境仍不可用，优先降级显示内嵌 1280×640 I420 静态 360° 预览，无内嵌帧时降级展示文件与轨道信息面板（绝不掩盖损坏或超限错误）。
- 尚未应用陀螺仪水平校正和 FlowState；未识别的 DNG 布局继续交由通用 camera-raw。
- 配对视频的关联读取需要工作区；未携带已验证标定的机型使用通用等距鱼眼投影，非 2:1 平面视频、缺少 GPano 等距柱状元数据的普通 JPEG 或未知 DNG 布局不接管。

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)。
- 扩展名用于收集候选，实际选择按探测等级及同级注册顺序确定；MIME 仅作说明，详见[插件协议](../../../docs/viewer-plugin-protocol.md)。

在仓库根目录运行插件测试：

```bash
pnpm test viewer/plugins/insta360
```

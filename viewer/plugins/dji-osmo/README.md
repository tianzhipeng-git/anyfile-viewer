# DJI Osmo 全景查看器 (`dji-osmo`)

针对已验证的 DJI Osmo 360 布局，提供本地交互式全景查看与播放。

## 基本介绍

- **插件 ID**：`dji-osmo`
- **格式入口**：`.jpg`、`.jpeg`、`.osv`
- **能力**：Osmo / OQ001 的 15520×7760 GPano 等距柱状 JPEG（等级 5）；OSV 双正方形鱼眼 HEVC/AVC 轨道（支持 8K/6K/4K 及可选音轨，等级 3）。
- **数据处理**：文件在浏览器本地只读处理，不上传。

## 实现原理

1. [src/probe.ts](src/probe.ts) 按内容有界探测：JPEG 严格校验 15520×7760、EXIF `Osmo`/`OQ001` 与 GPano 等距柱状元数据；OSV 顺序扫描顶层 ISO BMFF box 定位 `moov`（兼容任意 `free`/`mdat`/`camd` 顺序与 MP4/QuickTime 品牌），`moov ≤ 2 MiB` 直接读取，`moov > 2 MiB` 仅按需读取各轨 `hdlr`/`stsd` 跳过大样本表，校验 DJI 标记（`dvtm_*.proto`/`Osmo 360`/`OQ001`/`djmd`/`dbgi`/`camd`）及双等尺寸正方形鱼眼轨道，忽略私有数据轨与 MJPEG 缩略轨。
2. JPEG 按 `min(8192, WebGL MAX_TEXTURE_SIZE)` 保持 2:1 比例解码；OSV 使用 Mediabunny `BlobSource`（8 MiB 缓存）分段读取、WebCodecs 解码（每路 2 个 `CanvasSink` 槽）、Web Audio 主时钟（~1 s 预排）及 WebGL 片元着色器双鱼眼直接混合采样，不复制整文件或生成中间等距视频。
3. 浏览器缺 HEVC WebCodecs / Web Audio 能力时（`unsupported-environment`）降级展示：从头部 `free` box 的 `(name, offset, size)` 表定位 `covr` 封面 JPEG（`covr { data { … } }`），显示镜头分辨率、视频编码、容器与音频等文件信息及封面缩略图，不显示播放控件。
4. 进度条拖动松手后才提交解码，seek 严格串行并丢弃过期请求；双镜头焦距、光心、旋转（`thetaMax=100°`、`blend=8°`）基于三份真实 OQ001 样例跨镜头重叠带拟合标定。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/browser-video-viewer` | 复用 ISO BMFF / WebM 容器检查 |
| `@anyfile/viewer-protocol` | 插件协议、错误类型与本地化辅助 |
| `@anyfile/viewer-rendering` | 共享图片、音频或全景视口与资源管理 |
| `mediabunny@1.55.3` | 媒体容器读取、轨道访问与解码接口 |

全景投影与媒体会话复用共享渲染包，Mediabunny 仅用于完整媒体实现。

## 已知限制

- 当前范围以已验证机型和轨道布局为限，不代表任意 DJI 视频。
- 未应用陀螺仪稳定、DJI 私有元数据或 HDR 精确输出。
- DJI OP-041 DNG 是普通 Osmo Pocket RAW 照片，由 camera-raw 处理；HEVC 解码依赖浏览器和设备，缺少 HEVC 解码时仅显示降级元数据与封面缩略图。

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)。
- 扩展名用于收集候选，实际选择按探测等级及同级注册顺序确定；MIME 仅作说明，详见[插件协议](../../../docs/viewer-plugin-protocol.md)。

在仓库根目录运行插件测试：

```bash
pnpm test viewer/plugins/dji-osmo
```

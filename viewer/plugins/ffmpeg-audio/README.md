# FFmpeg 音频查看器 (`ffmpeg-audio`)

通过共享 FFmpeg Worker/WASM 运行时播放 AIFF / AIFC PCM、ASF audio-only WMA、M4A ALAC 与 WAVE IMA/MS ADPCM 音频。

## 基本介绍

- **插件 ID**：`ffmpeg-audio`
- **格式入口**：`.aif`、`.aiff`、`.aifc`、`.wma`、`.m4a`（ALAC）、`.wav`（IMA/MS ADPCM）
- **能力**：本地连续播放、暂停、进度跳转和音量控制。
- **数据处理**：文件在浏览器本地只读处理，不上传。

## 实现原理

1. [src/probe.ts](src/probe.ts) 依次尝试 AIFF/AIFC（FORM/COMM/SSND）、ASF audio-only、M4A（`moov` 内单个 ALAC 音轨且无视频轨）、WAVE（`fmt ` 为 IMA/MS ADPCM）；各路径都校验编码、声道、采样率，WMA/M4A 还要求没有主视频节目。
2. [src/index.ts](src/index.ts) 调用共享 `openFfmpeg(context, false, ...)`，并核对真实解码信息（codec、声道、采样率、无视频）与探测结果一致。
3. [共享播放运行时](../../ffmpeg-playback/src/index.ts) 管理 Worker、文件读取、PCM 队列、Web Audio 播放与销毁；ASF 头解析在共享包 [probe-asf.ts](../../ffmpeg-playback/src/probe-asf.ts)。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/ffmpeg-playback` | 共享 FFmpeg Worker/WASM 播放运行时与 ASF 头解析 |
| `@anyfile/viewer-protocol` | 插件协议、错误类型与本地化辅助 |

FFmpeg 资产和许可证由共享包管理，构建、裁剪及部署约束见[共享 FFmpeg 运行时](../../../docs/domains/videos.md#2-共享-anyfileffmpeg-playback-运行时)。

## 已知限制

- AIFF 只支持大端有符号 16/24-bit PCM，以及 AIFC 的大端 32-bit 浮点 PCM；单声道或双声道，采样率 8–96 kHz。
- M4A 只支持音频轨中单个 ALAC 编码，且容器内无视频轨；AAC 等由 `browser-audio` 承接。
- WMA 只支持 ASF audio-only 容器中的 WMA v1/v2，单声道或双声道，采样率 8–96 kHz；`.asf` 与 `.wmv` 由 `ffmpeg-video` 承接，ASF 内含视频节目时本插件拒绝。
- WAVE 只支持 IMA ADPCM（`fmt ` code 0x0011）与 MS ADPCM（0x0002），单声道或双声道，采样率 8–96 kHz；线性 PCM 由 `browser-audio` 承接。
- 依赖 Worker、WebAssembly 和 Web Audio；不是任意 FFmpeg 音频格式的通用入口。
- 运行时队列和操作超时受限，大文件的可播放性仍受解码吞吐与浏览器内存影响；见[音频支持矩阵](../../../docs/domains/audio.md)。

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)、[真实样例](examples/README.md)。
- 扩展名用于收集候选，实际选择按探测等级及同级注册顺序确定；MIME 仅作说明，详见[插件协议](../../../docs/viewer-plugin-protocol.md)。

在仓库根目录运行插件测试：

```bash
pnpm test viewer/plugins/ffmpeg-audio
```

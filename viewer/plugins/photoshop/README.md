# Photoshop 查看器 (`photoshop-document`)

读取 PSD/PSB 已保存的合成图，提供图像预览及文档信息。

## 基本介绍

- **插件 ID**：`photoshop-document`
- **格式入口**：`.psd`、`.psb`
- **能力**：缩放、旋转、适应窗口，查看尺寸、位深、色彩模式、图层数量与只读图层树侧栏（编组层级、显隐状态、不透明度、混合模式、边界与文字摘要）。
- **数据处理**：文件在浏览器本地只读处理，不上传。

## 实现原理

1. [src/index.ts](src/index.ts) 读取文件头后启动解码 Worker，不整文件预检大小上限。
2. 64 MiB 且 64 Mi 像素以内的文件走 [src/decode.ts](src/decode.ts)（`ag-psd` 跳过图层像素、缩略图与链接文件数据解码合成图与图层摘要）；超过 64 MiB（含 >256 MiB / >1 GiB `.psb`）或超大画布走 [src/range-inspect.ts](src/range-inspect.ts) 与 [src/composite-decode.ts](src/composite-decode.ts)，按范围读取跳过 Section 4 图层像素载荷，解析图层记录并仅读取 Section 5 合成图扫描线，在超出像素/边长预算时自动按比例降采样预览。
3. Worker 回传文档信息、图层摘要与 RGBA8 像素；[src/ui.ts](src/ui.ts) 在可缩放画布旁渲染只读图层树侧栏，16-bit/浮点像素转为 RGBA8 后经 ImageBitmap 交给视口；销毁时释放位图和 Worker。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/runtime-assets` | 共享 Worker RPC 客户端 |
| `@anyfile/viewer-protocol` | 插件协议、错误类型与本地化辅助 |
| `@anyfile/viewer-rendering` | 共享图片、音频或全景视口与资源管理 |
| `ag-psd@31.0.2` | PSD/PSB 合成图与文档元数据解析 |

ag-psd 仅在完整插件路径使用，解码在专用 Worker 中完成。

## 已知限制

- 不限制总文件体积（支持 >256 MiB / >1 GiB 大体积 `.psb`）；合成图在 64 Mi 像素与 16,384 px 边长内全分辨率解码，超出时自动按比例降采样至 ≤16 Mi 像素 / ≤8,192 px 预览（单扫描线与 RLE 行表均受有界内存预算保护）。
- 需要可用的合成图；不重建图层混合效果，不提供图层切换、图层像素解码、图层编辑、智能对象编辑或 Photoshop 完整排版。
- 图层树为只读元数据展示，侧栏最多渲染前 2,000 个图层；大文件图层节超过 32 MiB 时仅读取图层记录，不解析图层文字摘要。
- 高位深内容仅转为 8-bit 预览，不能视为专业 HDR 或完整色彩管理输出。

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)。
- 扩展名用于收集候选，实际选择按探测等级及同级注册顺序确定；MIME 仅作说明，详见[插件协议](../../../docs/viewer-plugin-protocol.md)。
- [样例目录](examples/)：用于本地打开检查。

在仓库根目录运行插件测试：

```bash
pnpm test viewer/plugins/photoshop
```

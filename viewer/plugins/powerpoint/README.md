# PowerPoint 查看器 (`powerpoint-presentation`)

在浏览器中预览 Office Open XML 格式的演示文稿（`.pptx` 与 `.ppsx` 放映文稿）。

## 基本介绍

- **插件 ID**：`powerpoint-presentation`
- **支持格式**：`.pptx`（`application/vnd.openxmlformats-officedocument.presentationml.presentation`）、`.ppsx`（`application/vnd.openxmlformats-officedocument.presentationml.slideshow`，PowerPoint 放映文稿）
- **能力**：幻灯片列表渲染、懒加载媒体与幻灯片、自适应缩放，每张幻灯片下方展示演讲者备注与批注（含作者与时间）；支持 Agent `./extract` 结构化读取（演示文稿属性、按幻灯片读取正文/列表/表格、演讲者备注与批注），并通过 `openEntry` 按 `entry:<包内路径>` 原样读取内嵌对象与媒体（如 `ppt/embeddings/Microsoft_Excel_Sheet1.xlsx`、`ppt/media/image1.png`）；`inspect` 把这些部件列为 `kind: "entry"` 目标
- **示例文件**：`examples/demo.pptx`、`examples/demo.ppsx`（同一内容，`slideshow.main+xml` 内容类型）
- **不支持**：旧版 `.ppt`、`.odp`、宏、动画播放（`.ppsx` 仅按普通轮播页展示，不自动进入放映）

## 实现原理

1. **打开流程**（`src/index.ts`）
   - 文件大小上限 128 MiB
   - 校验 ZIP 魔数（`PK\x03\x04`）
   - 流式读取为 `ArrayBuffer`

2. **渲染**（`@aiden0z/pptx-renderer`）
   - `PptxViewer.open(bytes, slidesContainer, options)`
   - `renderMode: "list"` — 垂直列表展示各幻灯片
   - `lazySlides: true`、`lazyMedia: true` — 按需渲染幻灯片与嵌入媒体
   - `listOptions: { batchSize: 4, initialSlides: 4, windowed: true }` — 窗口化批量加载
   - `fitMode: "contain"` — 幻灯片适应容器宽度
   - `pdfjs: false` — 不启用内嵌 PDF 幻灯片渲染
   - 使用 `RECOMMENDED_ZIP_LIMITS` 限制 ZIP 解压规模

3. **UI**
   - 工具栏 + 可滚动幻灯片区域
   - 打开幻灯片后异步读取每页关联的备注页与批注部件（`annotations.ts`，与 `./extract` 共用解析），按幻灯片顺序把演讲者备注和批注追加到对应幻灯片卡片下方；窗口化重挂载不会移除这些内容，尺寸变化重建列表后会自动补回
   - 备注与批注属于可选内容：部件缺失或无法解析时仅省略标注区域，不影响幻灯片渲染
   - 销毁时调用 `viewer.destroy()` 释放资源

## 依赖

| 包 | 用途 |
|---|---|
| `@aiden0z/pptx-renderer@1.2.4` | PPTX 幻灯片渲染 |
| `@anyfile/viewer-protocol` | 插件协议、错误类型与本地化辅助 |

## 已知限制

- 仅 `.pptx` / `.ppsx`，不支持 `.ppt`、`.odp`
- 128 MiB 文件大小硬上限
- 不播放动画、过渡效果、音视频自动播放
- 复杂 SmartArt、3D 模型、嵌入 Excel 图表等可能渲染不完整
- 内嵌 PDF 页（`pdfjs: false`）不会渲染
- 整文件读入内存；幻灯片/媒体懒加载仅优化渲染阶段
- 只读预览，不可编辑或导出

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)。
- 扩展名用于收集候选，实际选择按探测等级及同级注册顺序确定；MIME 仅作说明，详见[插件协议](../../../docs/viewer-plugin-protocol.md)。

在仓库根目录运行插件测试：

```bash
pnpm test viewer/plugins/powerpoint
```

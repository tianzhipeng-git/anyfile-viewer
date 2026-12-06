# 样例文件

| 文件 | 格式 | 来源 | 许可证 | 用途 |
|---|---|---|---|---|
| `Comics-USTemplate.kra` | Krita `.kra` | KDE Krita 官方模板 `krita/data/templates/comics/Comics-USTemplate.kra`（由 Krita 4.4.8 生成） | GPL-2.0-or-later（Krita） | 真实 Krita 文档：含 `mergedimage.png` 合成图与多层嵌套图层组（组 / 绘制层 / 克隆层 / 矢量层） |
| `fill_outlines.ora` | OpenRaster `.ora` | MyPaint 测试集 `tests/fill_outlines.ora` | GPL-2.0-or-later（MyPaint） | 真实 OpenRaster：多层嵌套 `stack`，含 `visibility`/`composite-op` 与一个仅覆盖画布的 `mergedimage.png` |
| `smallimage.ora` | OpenRaster `.ora` | MyPaint 测试集 `tests/smallimage.ora` | GPL-2.0-or-later（MyPaint） | 无 `mergedimage.png`、仅有 `Thumbnails/thumbnail.png` 的 OpenRaster，用于验证缩略图回退 |

以上均为真实软件/官方测试集生成的原创文件，仅用于本地查看器解析与渲染验证。许可证归原作者所有。

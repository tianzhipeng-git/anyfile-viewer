# 样例

| 文件 | 用途 | 来源 | 许可 |
|---|---|---|---|
| `orion-nebula.fits` | 64×48 float32 星云图像（BITPIX -32）、WCS 字段（RA---TAN / DEC--TAN、CRPIX、CRVAL、CDELT）、OBJECT/TELESCOP/EXPTIME 等头信息 | 用 `astropy`（BSD-3-Clause）按 FITS 标准生成的合成数据 | 本项目原创，可再分发 |
| `star-catalog.fits` | 空 PRIMARY + 20 行 6 列 BINTABLE `CATALOG`（ID/NAME/RA/DEC/FLUX/MAG，含 TUNIT） | 用 `astropy` 按 FITS 标准生成的合成数据 | 本项目原创，可再分发 |
| `truncated-header.fits` | 负样例：只保留 720 字节的截断头部 | 由 `orion-nebula.fits` 截断而来 | 同上 |
| `disguised-text.fits` | 负样例：纯文本改名为 `.fits` | 本项目原创 | 本项目原创，可再分发 |

样例全部为合成数值序列，不含个人身份信息。

# 样例

| 文件 | 来源 | 用途 |
|---|---|---|
| `greeting.pkl` | Python 3.11 `pickle.dump(..., protocol=4)` 原创 | 协议 4 的字符串/列表/元组/浮点字段（29 个操作码） |
| `protocol0.pkl` | Python 3.11 `pickle.dump(..., protocol=0)` 原创 | 协议 0 文本流（`V`/`I`/`p` 行式操作码） |
| `protocol5.pkl` | Python 3.11 `pickle.dump(..., protocol=5)` 原创 | `BYTEARRAY8`（`0x96`）与 `LONG1` 大整数 |
| `empty.pkl` | Python 3.11 `pickle.dump({}, protocol=4)` 原创 | 最小 `EMPTY_DICT` 流 |
| `suspicious.pkl` | Python 3.11 `pickle.dump` 含 `os.system` 的 `__reduce__` 类（未执行） | 可疑全局引用（`posix.system`）告警 |
| `tensors.pt` | PyTorch 2.2 `torch.save` 原创 | PyTorch ZIP 检查点：`tensors/data.pkl`、两个张量数据条目与 `_rebuild_tensor_v2` |
| `tensors-legacy.pt` | PyTorch 2.2 `torch.save(..., _use_new_zipfile_serialization=False)` 原创 | 旧版多段 pickle 流（只解析第一段） |
| `truncated.pkl` | `greeting.pkl` 截断到 30 字节（原创负样例） | 无 `STOP` 的截断流，`open()` 报 `invalid-file` |
| `corrupt.pkl` | 原创负样例纯文本 | 非 pickle 文本，探测返回 0 |

以上样例均由本仓库原创生成（Python 3.11 `pickle` 与 PyTorch 2.2），按 Apache-2.0 随仓库分发。

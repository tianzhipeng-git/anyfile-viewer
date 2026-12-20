# 样例

| 文件 | 用途 | 来源 | 许可 |
|---|---|---|---|
| `windows-x86-crash.dmp` | Windows x86 崩溃转储：`EXCEPTION_ACCESS_VIOLATION`（0xC0000005）、2 个线程、13 个模块、3 段已捕获内存、SystemInfo/MiscInfo/MemoryList 流 | [google/breakpad `src/processor/testdata/minidump2.dmp`](https://github.com/google/breakpad/blob/main/src/processor/testdata/minidump2.dmp) | BSD-3-Clause（Google Breakpad） |
| `truncated-header.dmp` | 负样例：只保留 20 字节头部 | 由上面的样例截断而来 | 同上 |
| `disguised-text.dmp` | 负样例：纯文本改名为 `.dmp` | 本项目原创 | 本项目原创，可再分发 |

样例是上游公开测试夹具，只包含测试进程的模块路径与栈地址，不含个人身份信息。

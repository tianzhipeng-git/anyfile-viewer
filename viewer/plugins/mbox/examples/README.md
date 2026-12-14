# Mbox 邮箱归档样例

`mailbox.mbox` 为手工构造的 Thunderbird 风格 mbox 归档（纯文本，可安全入库），包含三封邮件，覆盖不同 MIME 结构：

1. **Project kickoff notes** — `text/plain; charset=utf-8`，简单 7bit 正文。
2. **Re: Project kickoff notes** — `multipart/alternative`，同时含 quoted-printable 的纯文本与 HTML 部分，并带 `In-Reply-To` 头。
3. **Quarterly checklist attached** — `multipart/mixed`，正文加一个 Base64 编码的 `checklist.txt` 附件。

用于验证分隔行索引、邮件头解析、quoted-printable/Base64 解码、multipart 展开与附件清单。内容为原创，无版权限制。

# 邮箱归档查看器 (`mbox-archive`)

## 基本介绍

- **插件 ID**：`mbox-archive`
- **格式入口**：`.mbox`

支持 `.mbox` 邮箱归档（Thunderbird 文件夹、Apple Mail 导出、Google Takeout 邮件导出等），按 mbox `From ` 分隔行索引全部邮件，列出每封邮件的发件人、主题、日期与附件数量，并提供筛选、分页与单封邮件详情（正文、原始邮件头、附件清单）。

## 实现原理

插件用有界字节范围扫描定位分隔行：分隔行必须位于行首，且（符合 mbox/mboxo 约定）前面是空行，避免把正文中以 `From ` 开头的引用行误判为新邮件。索引阶段按 512 KiB 分块读取（`file.slice()` 惰性读），只记录每封邮件的字节偏移，不整体载入文件。

单封邮件按偏移量读入（上限 4 MiB），在首个空行处切分邮件头与正文，解码 RFC 2047 编码主题、quoted-printable 与 Base64 正文、multipart/alternative 与 multipart/mixed 结构，并按声明字符集解码。HTML 正文回退为去除标签后的纯文本。文件内容始终以 `textContent` 展示，不执行其中脚本，也不加载外部资源。

打开时若邮件数不超过 2,000 封，会额外统计整档最早/最晚日期、发件人分布与附件总数；超出则只做索引，以保证大归档秒开。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/viewer-protocol` | 插件协议、错误类型、本地化与文本分页辅助 |
| `@anyfile/viewer-ui` | 共享 Inspector UI Kit 原语与宿主主题变量 |
| `@anyfile/viewer-test` | 仅测试使用（样例上下文与 extract 合规校验） |

没有第三方解析器、Worker、WASM 或网络请求，使用浏览器 `TextDecoder`、`atob` 与原生 DOM API。

## Agent extract

[src/extract.ts](src/extract.ts) 在 Node worker 内复用 `parse.ts` 的 `indexMbox()` / `readMessage()`，经 `context.file` 惰性 `slice()` 读取：

- `inspect`：邮件总数、最早/最晚日期、发件人 Top 20 与附件统计（邮件数 ≤ 2,000 时统计），并列出最多 50 个 `message:<n>` 目标（`targetsTruncated` 标记是否截断）。
- `read` 目标：`messages`（序号、日期、发件人、主题、附件数的 Markdown 表格，`row:` 游标）；`message:<n>`（主题、收发件人、日期、Message-ID、附件清单与正文，正文最多 16 KiB，`line:` 游标）。`messages` 支持 `filter`。不支持 `query`/`render`。附件清单会标出 `attachment:<n>:<i>` 的 entry 标识。
- `openEntry`：`attachment:<n>:<i>` 读取第 `n` 封邮件的第 `i` 个附件解码后的原始字节（`maxBytes` 上限，超出报 `resource-limit`），可直接交给 Agent 递归 `inspect`/`read` 或 `render`。

## 已知限制

- 归档索引上限 512 MiB；超大归档只索引不统计整档信息。
- 单个附件按所在邮件读入（邮件读入上限 4 MiB），超出部分被截断。
- 加密、DRM 或受密码保护的邮件不解密。
- 单封邮件读入上限 4 MiB、正文展示预算 1 MiB（Web）/ 16 KiB（Agent），超出将截断并标注。
- 严格按 mbox/mboxo 约定识别分隔行；不符合 RFC 5322 的异常邮件可能出现乱码。

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)、[解析核心](src/parse.ts)。
- 探测读取前 64 KiB，要求首行为 mbox `From <sender> <date>` 分隔行，且在首个空行前出现 `Subject`/`Date`/`From`/`Received`/`Message-ID`/`MIME-Version` 等邮件头。
- [样例目录](examples/)：`mailbox.mbox` 为包含纯文本、multipart/alternative、multipart/mixed 的 Thunderbird 风格归档。

在仓库根目录运行插件测试：

```bash
pnpm test viewer/plugins/mbox
```

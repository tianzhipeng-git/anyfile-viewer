# OFX 对账单查看器 (`ofx-statement`)

## 基本介绍

- **插件 ID**：`ofx-statement`
- **格式入口**：`.ofx` / `.qfx` / `.qbo`（OFX 1.x SGML 与 OFX 2.x XML）

在浏览器本地读取银行、信用卡对账单：按账户展示币种、账户号、对账期间、账面余额与可用余额，以及交易表（日期、类型、金额、名称、备注、FITID）。支持 OFX 1.x SGML（`OFXHEADER` 头块）与 OFX 2.x XML；`.qfx`（Quicken）与 `.qbo`（QuickBooks）使用同一结构。

## 实现原理

- `src/parser.ts`：有界文本解析器把 OFX 1.x SGML（叶子元素不带闭合标签）与 OFX 2.x XML 统一解析为节点树；识别 `STMTRS`（银行）、`CCSTMTRS`（信用卡）与 `INVSTMTRS`（投资）三类对账单，读取 `BANKTRANLIST` 的 `STMTTRN` 交易与 `LEDGERBAL` / `AVAILBAL` 余额，并收集非 INFO 的状态告警。
- `src/probe.ts`：有界读取文件头 64 KiB，确认 `<OFX>` 根与 OFX 头标记或标准消息集。
- `src/ui.ts`：复用 `@anyfile/viewer-ui` 的 Inspector 壳层、键值卡与数据表，按对账单分组展示账户摘要、余额与交易；界面最多显示 30 个对账单、1000 条交易。
- `src/extract.ts`：`inspect` 输出对账单/交易计数、币种、日期范围与机构信息；`read` 提供 `statements`、`transactions` 两个 Markdown 表目标与 `statement:<n>` 详情（行游标、`filter`）。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/viewer-protocol` | 插件协议、错误类型与 `./extract` 分页工具 |
| `@anyfile/viewer-ui` | Inspector UI 原语与数据表 |
| `@anyfile/dev-binary-core` | 有界 `readFileRange` |

没有第三方解析器、Worker、WASM 或网络请求。

## Agent extract

- `inspect`：`version`、`statementCount`、`transactionCount`、`currencies`、`firstDate` / `lastDate`、`organization`、`financialId`、`serverDate`、`warningCount`；目标为 `statements`、`transactions` 与最多 100 个 `statement:<n>`。
- `read`：`statements`（每行一个对账单摘要）、`transactions`（全部交易）与 `statement:<n>`（账户、余额与交易明细）；均支持 `filter` 与游标分页。不支持 `query` / `renderImage`。

## 已知限制

- 投资账户只列出 `INVSTMTRS` 的账户摘要，不解析持仓、证券与投资交易明细。
- 只按 OFX 1.x 的叶子元素边界与 OFX 2.x 的 XML 闭合标签解析，非标准文件按文本容错。
- 单文件上限 128 MiB；只读：不发起 OFX 请求、不编辑也不保存。

## 开发与验证

- [格式声明](src/manifest.ts)、[探测](src/probe.ts)、[解析器](src/parser.ts)、[视图](src/ui.ts)、[提取器](src/extract.ts)。
- [样例目录](examples/)：来自 ofxparse 测试集（MIT）的真实 OFX / QFX 样例与原创负样例。

在仓库根目录运行插件测试：

```bash
pnpm test viewer/plugins/ofx-statement
```

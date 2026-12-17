# 样例

| 文件 | 来源 | 用途 |
|---|---|---|
| `checking.ofx` | ofxparse 测试集 `tests/fixtures/checking.ofx`（MIT，https://github.com/jseutter/ofxparse） | OFX 1.02 SGML 支票账户：3 条交易与两个余额 |
| `credit-card.ofx` | ofxparse 测试集 `tests/fixtures/anzcc.ofx`（MIT） | OFX 2.03 XML 信用卡账户（含 `<?OFX?>` 头） |
| `multiple-accounts.ofx` | ofxparse 测试集 `tests/fixtures/multiple_accounts.ofx`（MIT） | OFX 2.11 XML 两个银行账户、无交易 |
| `bank-medium.ofx` | ofxparse 测试集 `tests/fixtures/bank_medium.ofx`（MIT） | 紧凑 SGML 样式与带时区的 OFX 日期 |
| `empty-tags.ofx` | ofxparse 测试集 `tests/fixtures/ofx-v102-empty-tags.ofx`（MIT） | 空叶子标签与缺失字段 |
| `signon-error.ofx` | ofxparse 测试集 `tests/fixtures/signon_fail.ofx`（MIT） | 登录状态 ERROR 告警 |
| `statement-error.ofx` | ofxparse 测试集 `tests/fixtures/error_message.ofx`（MIT） | 对账单状态 ERROR 告警、无对账单 |
| `disguised-text.ofx` | 原创负样例 | 纯文本改名为 `.ofx`，探测返回 0 并回退 Hex |

以上真实样例来自 ofxparse（MIT）测试集，按其许可证分发并在此注明出处。

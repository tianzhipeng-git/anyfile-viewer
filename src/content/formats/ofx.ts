import { defineFormat } from "./define-format";

export const ofxFormat = defineFormat("ofx", "code-data", 3,
  {
    name: "OFX statement",
    title: "Open OFX Bank Statement Files Online",
    description: "Read OFX, QFX and QBO bank statements in your browser — accounts, balances and transactions.",
    introduction: "OFX is the exchange format used by banks and by Quicken and QuickBooks. Anyfile reads the statement locally and lists each account's balances and transactions in date order.",
    canShow: ["Checking, savings and credit card statements with balances", "Transaction date, type, amount, name, memo and FITID", "OFX 1.x SGML and OFX 2.x XML files saved as .ofx, .qfx or .qbo"],
    limitations: ["Investment holdings and positions are not listed", "No OFX requests or file editing; read-only", "Input is limited to 128 MiB"],
    faq: [{ question: "Does opening a statement connect to my bank?", answer: "No. Anyfile only reads the file you choose; it makes no network requests and changes nothing." }],
  },
  {
    name: "OFX 对账单",
    title: "在线打开 OFX 银行对账单文件",
    description: "在浏览器中阅读 OFX、QFX 和 QBO 银行对账单，查看账户、余额与交易明细，无需上传。",
    introduction: "OFX 是银行、Quicken 与 QuickBooks 使用的交换格式。Anyfile 在本地读取对账单，按日期列出每个账户的余额与交易。",
    canShow: ["支票、储蓄与信用卡对账单及其余额", "交易日期、类型、金额、名称、备注与 FITID", "保存为 .ofx、.qfx 或 .qbo 的 OFX 1.x SGML 与 OFX 2.x XML 文件"],
    limitations: ["不列出投资账户持仓", "不发起 OFX 请求，也不编辑文件；只读", "输入上限 128 MiB"],
    faq: [{ question: "打开对账单会连接我的银行吗？", answer: "不会。Anyfile 只读取你选择的文件，不发起网络请求，也不修改任何内容。" }],
  },
  {},
  undefined,
  ["qfx", "qbo"],
);

import { interpolate, selectMessages, type Locale } from "@anyfile/viewer-protocol";
import { createDataTable, createInspectorShell, createKeyValueList, createNotice, createSection, el, type KeyValueItem } from "@anyfile/viewer-ui";

import type { OfxDocument, OfxStatement } from "./parser";

const MAX_RENDERED_STATEMENTS = 30;
const MAX_RENDERED_TRANSACTIONS = 1_000;

const extraStyles = `
  .anyfile-ofx-viewer__statement { display: flex; flex-direction: column; gap: 8px; }
  .anyfile-ofx-viewer__table { font-variant-numeric: tabular-nums; }
`;

function balanceValue(balance: OfxStatement["ledgerBalance"], copy: { asOf: string }): string {
  if (!balance) return "—";
  if (!balance.asOf) return balance.amount || "—";
  return `${balance.amount || "—"} ${interpolate(copy.asOf, { date: balance.asOf })}`;
}

export function createOfxView(fileName: string, document: OfxDocument, locale: Locale) {
  const copy = selectMessages(locale, {
    en: {
      description: "OFX financial statement · read-only",
      statements: "Statements", transactions: "Transactions", statement: "Statement", kind: "Kind",
      account: "Account", accountType: "Account type", institution: "Institution ID",
      currency: "Currency", period: "Period", ledgerBalance: "Ledger balance",
      availableBalance: "Available balance", asOf: "as of {date}", to: "to",
      date: "Date", type: "Type", amount: "Amount", name: "Name", memo: "Memo", fitId: "FITID",
      version: "OFX version", organization: "Organization", serverDate: "Server date",
      empty: "This OFX file contains no account statements.",
      noTransactions: "This statement has no transactions.",
      hidden: "… {count} more transactions not shown.",
      statementsHidden: "… {count} more statements not shown.",
    },
    "zh-CN": {
      description: "OFX 财务对账单 · 只读",
      statements: "对账单", transactions: "交易", statement: "对账单", kind: "类型",
      account: "账户", accountType: "账户类型", institution: "机构编号",
      currency: "币种", period: "期间", ledgerBalance: "账面余额",
      availableBalance: "可用余额", asOf: "截至 {date}", to: "至",
      date: "日期", type: "类型", amount: "金额", name: "名称", memo: "备注", fitId: "交易 ID",
      version: "OFX 版本", organization: "机构", serverDate: "服务器日期",
      empty: "此 OFX 文件没有账户对账单。",
      noTransactions: "该对账单没有交易记录。",
      hidden: "……还有 {count} 条交易未显示。",
      statementsHidden: "……还有 {count} 个对账单未显示。",
    },
  });

  const shell = createInspectorShell({
    className: "anyfile-ofx-viewer",
    title: fileName,
    subtitle: copy.description,
    viewportClassName: "anyfile-ofx-viewer__viewport",
    extraStyles,
  });

  const transactionCount = document.statements.reduce((sum, statement) => sum + statement.transactions.length, 0);
  const summary: KeyValueItem[] = [];
  if (document.version) summary.push({ label: copy.version, value: document.version, mono: true });
  if (document.organization) summary.push({ label: copy.organization, value: document.organization });
  if (document.serverDate) summary.push({ label: copy.serverDate, value: document.serverDate, mono: true });
  summary.push({ label: copy.statements, value: String(document.statements.length) });
  summary.push({ label: copy.transactions, value: String(transactionCount) });
  shell.viewport.append(createKeyValueList(summary, { variant: "cards" }));

  for (const warning of document.warnings) shell.viewport.append(createNotice(warning, "warning"));

  if (document.statements.length === 0) {
    shell.viewport.append(createNotice(copy.empty, "info"));
  }

  let budget = MAX_RENDERED_TRANSACTIONS;
  document.statements.slice(0, MAX_RENDERED_STATEMENTS).forEach((statement) => {
    const heading = `${copy.statement} ${statement.index + 1}${statement.accountId ? ` — ${statement.accountId}` : ""}`;
    const overview = createKeyValueList([
      { label: copy.kind, value: statement.kind },
      { label: copy.account, value: statement.accountId || "—", mono: true },
      { label: copy.accountType, value: statement.accountType || "—" },
      { label: copy.institution, value: statement.institutionId || "—", mono: true },
      { label: copy.currency, value: statement.currency || "—", mono: true },
      { label: copy.period, value: `${statement.startDate || "?"} ${copy.to} ${statement.endDate || "?"}` },
      { label: copy.ledgerBalance, value: balanceValue(statement.ledgerBalance, copy) },
      { label: copy.availableBalance, value: balanceValue(statement.availableBalance, copy) },
    ], { variant: "cards" });

    const content: HTMLElement[] = [overview];
    if (statement.transactions.length === 0) {
      content.push(el("p", "anyfile-inspector__muted", copy.noTransactions));
    } else {
      const visible = statement.transactions.slice(0, budget);
      budget -= visible.length;
      const table = createDataTable({
        className: "anyfile-ofx-viewer__table",
        columns: [
          { label: copy.date, nowrap: true },
          { label: copy.type },
          { label: copy.amount, align: "end", mono: true, nowrap: true },
          { label: copy.name },
          { label: copy.memo },
          { label: copy.fitId, mono: true },
        ],
        rows: visible.map((transaction) => [
          transaction.date, transaction.type, transaction.amount,
          transaction.name, transaction.memo, transaction.fitId,
        ]),
        emptyMessage: copy.noTransactions,
      });
      shell.onDispose(() => table.dispose());
      content.push(table.element);
      if (statement.transactions.length > visible.length) {
        content.push(createNotice(interpolate(copy.hidden, { count: statement.transactions.length - visible.length }), "info"));
      }
    }
    shell.viewport.append(createSection(heading, content));
  });

  if (document.statements.length > MAX_RENDERED_STATEMENTS) {
    shell.viewport.append(createNotice(interpolate(copy.statementsHidden, { count: document.statements.length - MAX_RENDERED_STATEMENTS }), "info"));
  }

  return { root: shell.root, dispose: () => shell.dispose() };
}

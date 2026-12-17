import {
  AgentError,
  abortError,
  escapeMarkdownCell,
  isViewerAbortError,
  paginateLines,
  parsePositionCursor,
  readBlob,
  renderMarkdownTablePage,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import { MAX_OFX_BYTES, decodeOfxText, parseOfxDocument, type OfxDocument, type OfxStatement, type OfxTransaction } from "./parser";

const PLUGIN_ID = "ofx-statement";
const MAX_STATEMENT_TARGETS = 100;

const STATEMENT_COLUMNS = ["#", "Kind", "Account", "Account type", "Currency", "From", "To", "Transactions", "Ledger balance"];
const TRANSACTION_COLUMNS = ["#", "Stmt", "Date", "Type", "Amount", "Name", "Memo", "FITID"];

async function load(context: ExtractContext): Promise<OfxDocument> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > MAX_OFX_BYTES) {
    throw new AgentError("resource-limit", "The statement exceeds the 128 MiB limit.", { pluginId: PLUGIN_ID });
  }
  try {
    const bytes = await readBlob(context.file, context.signal);
    return parseOfxDocument(decodeOfxText(bytes));
  } catch (error) {
    if (isViewerAbortError(error)) throw error;
    if (error instanceof AgentError) throw error;
    throw new AgentError("invalid-file", "The file is damaged or is not a valid OFX statement.", {
      pluginId: PLUGIN_ID,
      cause: error,
    });
  }
}

function statementRow(statement: OfxStatement): string[] {
  return [
    String(statement.index + 1),
    statement.kind,
    statement.accountId,
    statement.accountType,
    statement.currency,
    statement.startDate,
    statement.endDate,
    String(statement.transactions.length),
    statement.ledgerBalance?.amount ?? "",
  ];
}

function transactionRow(position: number, statementNumber: number, transaction: OfxTransaction): string[] {
  return [
    String(position),
    String(statementNumber),
    transaction.date,
    transaction.type,
    transaction.amount,
    transaction.name,
    transaction.memo,
    transaction.fitId,
  ];
}

function readStatements(document: OfxDocument, params: ReadParams): ReadResult {
  const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
  if (start > document.statements.length) {
    throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
  }
  const needle = params.filter?.trim().toLowerCase();
  const page = renderMarkdownTablePage({
    columns: STATEMENT_COLUMNS,
    rows: document.statements.slice(start).map((statement) => {
      const row = statementRow(statement);
      return !needle || row.some((value) => value.toLowerCase().includes(needle)) ? row : null;
    }),
    start,
    maxBytes: params.maxBytes,
    cursorPrefix: "row:",
  });
  return needle ? { ...page, filterApplied: true } : page;
}

function readTransactions(document: OfxDocument, params: ReadParams): ReadResult {
  const flat: Array<{ readonly statementNumber: number; readonly transaction: OfxTransaction }> = [];
  for (const statement of document.statements) {
    for (const transaction of statement.transactions) flat.push({ statementNumber: statement.index + 1, transaction });
  }
  const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
  if (start > flat.length) {
    throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
  }
  const needle = params.filter?.trim().toLowerCase();
  const page = renderMarkdownTablePage({
    columns: TRANSACTION_COLUMNS,
    rows: flat.slice(start).map((entry, offset) => {
      const row = transactionRow(start + offset + 1, entry.statementNumber, entry.transaction);
      return !needle || row.some((value) => value.toLowerCase().includes(needle)) ? row : null;
    }),
    start,
    maxBytes: params.maxBytes,
    cursorPrefix: "row:",
  });
  return needle ? { ...page, filterApplied: true } : page;
}

function balanceText(balance: OfxStatement["ledgerBalance"]): string {
  if (!balance) return "(none)";
  return balance.asOf ? `${balance.amount || "?"} (as of ${balance.asOf})` : balance.amount || "?";
}

function statementDetailLines(statement: OfxStatement): string[] {
  const lines: string[] = [
    `# Statement ${statement.index + 1} (${statement.kind})`,
    "",
    `- **Account**: ${statement.accountId || "(unknown)"}`,
    `- **Account type**: ${statement.accountType || "(unknown)"}`,
    `- **Institution ID**: ${statement.institutionId || "(unknown)"}`,
    `- **Currency**: ${statement.currency || "(unknown)"}`,
    `- **Period**: ${statement.startDate || "?"} → ${statement.endDate || "?"}`,
    `- **Ledger balance**: ${balanceText(statement.ledgerBalance)}`,
    `- **Available balance**: ${balanceText(statement.availableBalance)}`,
    `- **Transactions**: ${statement.transactions.length}`,
  ];
  if (statement.transactions.length === 0) {
    lines.push("", "No transactions.");
    return lines;
  }
  lines.push("", "## Transactions", "");
  lines.push(`| ${TRANSACTION_COLUMNS.join(" | ")} |`);
  lines.push(`| ${TRANSACTION_COLUMNS.map(() => "---").join(" | ")} |`);
  statement.transactions.forEach((transaction, index) => {
    lines.push(`| ${transactionRow(index + 1, statement.index + 1, transaction).map(escapeMarkdownCell).join(" | ")} |`);
  });
  return lines;
}

function readStatementDetail(statement: OfxStatement, params: ReadParams): ReadResult {
  let lines = statementDetailLines(statement);
  const needle = params.filter?.trim().toLowerCase();
  if (needle) lines = lines.filter((line) => line.toLowerCase().includes(needle));
  const page = paginateLines(lines, params.cursor, params.maxBytes, PLUGIN_ID);
  return {
    content: page.content,
    contentType: "markdown",
    truncated: page.truncated,
    ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    ...(needle ? { filterApplied: true } : {}),
  };
}

function documentMetadata(document: OfxDocument, sizeBytes: number) {
  let transactionCount = 0;
  let firstDate = "";
  let lastDate = "";
  for (const statement of document.statements) {
    transactionCount += statement.transactions.length;
    for (const transaction of statement.transactions) {
      if (!transaction.date) continue;
      if (!firstDate || transaction.date < firstDate) firstDate = transaction.date;
      if (!lastDate || transaction.date > lastDate) lastDate = transaction.date;
    }
  }
  const currencies = [...new Set(document.statements.map(({ currency }) => currency).filter(Boolean))];
  return {
    version: document.version || null,
    statementCount: document.statements.length,
    transactionCount,
    currencies,
    firstDate: firstDate || null,
    lastDate: lastDate || null,
    organization: document.organization || null,
    financialId: document.financialId || null,
    serverDate: document.serverDate || null,
    warningCount: document.warnings.length,
    sizeBytes,
  };
}

const ofxStatementExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const document = await load(context);
    const targets: TargetEntry[] = [
      { id: "statements", title: "Account statements", kind: "table", size: document.statements.length },
      { id: "transactions", title: "All transactions", kind: "table", size: document.statements.reduce((sum, s) => sum + s.transactions.length, 0) },
    ];
    for (const statement of document.statements.slice(0, MAX_STATEMENT_TARGETS)) {
      const label = [statement.kind, statement.accountId].filter(Boolean).join(" ");
      targets.push({
        id: `statement:${statement.index + 1}`,
        title: `Statement ${statement.index + 1}${label ? ` — ${label}` : ""} (${statement.transactions.length} transactions)`,
        kind: "statement",
        size: statement.transactions.length,
      });
    }
    return {
      metadata: documentMetadata(document, context.source.size),
      targets,
      ...(document.statements.length > MAX_STATEMENT_TARGETS ? { targetsTruncated: true } : {}),
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const document = await load(context);
    const target = params.target ?? "statements";
    if (target === "statements") return readStatements(document, params);
    if (target === "transactions") return readTransactions(document, params);
    const match = /^statement:(\d+)$/.exec(target);
    const statement = match ? document.statements[Number(match[1]) - 1] : undefined;
    if (!statement) throw new AgentError("target-not-found", `Statement target not found: "${target}".`, { pluginId: PLUGIN_ID });
    return readStatementDetail(statement, params);
  },
};

export default ofxStatementExtractor;

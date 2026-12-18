import { ViewerError } from "@anyfile/viewer-protocol";

export const MAX_OFX_BYTES = 128 * 1024 * 1024;

export type OfxStatementKind = "bank" | "credit-card" | "investment";

export interface OfxNode {
  readonly name: string;
  readonly text: string;
  readonly children: readonly OfxNode[];
}

export interface OfxTransaction {
  readonly date: string;
  readonly type: string;
  readonly amount: string;
  readonly fitId: string;
  readonly name: string;
  readonly memo: string;
  readonly checkNumber: string;
}

export interface OfxBalance {
  readonly amount: string;
  readonly asOf: string;
}

export interface OfxStatement {
  readonly index: number;
  readonly kind: OfxStatementKind;
  readonly currency: string;
  readonly accountId: string;
  readonly accountType: string;
  readonly institutionId: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly ledgerBalance: OfxBalance | null;
  readonly availableBalance: OfxBalance | null;
  readonly transactions: readonly OfxTransaction[];
}

export interface OfxStatus {
  readonly code: string;
  readonly severity: string;
  readonly message: string;
}

export interface OfxDocument {
  readonly version: string;
  readonly statements: readonly OfxStatement[];
  readonly warnings: readonly string[];
  readonly signOn: OfxStatus | null;
  readonly organization: string;
  readonly financialId: string;
  readonly serverDate: string;
}

interface MutableNode {
  name: string;
  text: string;
  children: MutableNode[];
}

function appendLeaf(stack: MutableNode[]): void {
  const leaf = stack.pop();
  if (leaf) stack[stack.length - 1].children.push(leaf);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith("#")) {
      const codePoint = entity[1] === "x" || entity[1] === "X"
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
    }
    return ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function toNode(node: MutableNode): OfxNode {
  return { name: node.name, text: decodeEntities(node.text.trim()), children: node.children.map(toNode) };
}

/**
 * Parses the OFX 1.x SGML style (leaf elements are not closed) and the OFX 2.x XML
 * style into one tree. A leaf is closed implicitly when its text is followed by
 * another tag; explicit closing tags close both leaf and aggregate elements.
 */
export function parseOfxTree(source: string): OfxNode | null {
  const text = source.replace(/^\uFEFF/, "");
  const start = text.search(/<OFX[\s>]/i);
  if (start < 0) return null;
  const root: MutableNode = { name: "", text: "", children: [] };
  const stack: MutableNode[] = [root];
  let i = start;
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    if (lt < 0) break;
    if (lt > i) stack[stack.length - 1].text += text.slice(i, lt);
    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      i = end < 0 ? text.length : end + 3;
      continue;
    }
    if (text.startsWith("<?", lt)) {
      const end = text.indexOf("?>", lt + 2);
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    const gt = text.indexOf(">", lt + 1);
    if (gt < 0) break;
    const raw = text.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!raw) continue;
    if (raw.startsWith("/")) {
      const name = raw.slice(1).trim().toUpperCase();
      while (stack.length > 1 && stack[stack.length - 1].name !== name && stack[stack.length - 1].text.trim() !== "") appendLeaf(stack);
      if (stack.length > 1 && stack[stack.length - 1].name === name) appendLeaf(stack);
      continue;
    }
    const selfClosing = raw.endsWith("/");
    const name = (selfClosing ? raw.slice(0, -1) : raw).trim().split(/\s+/, 1)[0].toUpperCase();
    if (!name) continue;
    while (stack.length > 1 && stack[stack.length - 1].text.trim() !== "") appendLeaf(stack);
    const node: MutableNode = { name, text: "", children: [] };
    if (selfClosing) stack[stack.length - 1].children.push(node);
    else stack.push(node);
  }
  while (stack.length > 1) appendLeaf(stack);
  const ofx = root.children.find((node) => node.name === "OFX");
  return ofx ? toNode(ofx) : null;
}

function child(node: OfxNode | undefined, name: string): OfxNode | undefined {
  return node?.children.find((item) => item.name === name);
}

function childText(node: OfxNode | undefined, name: string): string {
  return child(node, name)?.text ?? "";
}

/** `YYYYMMDDHHMMSS[.sss][offset:tz]` -> `YYYY-MM-DD`, otherwise the trimmed input. */
export function normalizeOfxDate(raw: string): string {
  const match = /^(\d{4})(\d{2})(\d{2})/.exec(raw.trim());
  return match ? `${match[1]}-${match[2]}-${match[3]}` : raw.trim();
}

const CHARSET_LABELS: Record<string, string> = {
  "1250": "windows-1250", "1251": "windows-1251", "1252": "windows-1252", "1253": "windows-1253",
  "1254": "windows-1254", "1255": "windows-1255", "1256": "windows-1256", "1257": "windows-1257",
  "1258": "windows-1258", "932": "shift_jis", "936": "gbk", "949": "euc-kr", "950": "big5",
  "65001": "utf-8", "8859-1": "iso-8859-1", "utf8": "utf-8",
};

function charsetLabel(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase().replace(/^["']|["']$/g, "");
  return CHARSET_LABELS[normalized] ?? normalized;
}

/** OFX 1.x declares `CHARSET:1252`, OFX 2.x uses the XML declaration encoding attribute. */
export function decodeOfxText(bytes: Uint8Array): string {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 512)));
  const raw = /^\s*CHARSET\s*:\s*(\S+)/im.exec(head)?.[1] ?? /<[?]xml[^>]*encoding\s*=\s*["']([^"']+)["']/i.exec(head)?.[1];
  const label = charsetLabel(raw);
  if (label) {
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // Unknown label: fall through to the UTF-8 / windows-1252 defaults.
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function readStatus(node: OfxNode | undefined): OfxStatus | null {
  if (!node) return null;
  const code = childText(node, "CODE");
  const severity = childText(node, "SEVERITY");
  const message = childText(node, "MESSAGE");
  return code || severity || message ? { code, severity, message } : null;
}

function readBalance(node: OfxNode | undefined, name: string): OfxBalance | null {
  const balance = child(node, name);
  if (!balance) return null;
  const amount = childText(balance, "BALAMT");
  const asOf = normalizeOfxDate(childText(balance, "DTASOF"));
  return amount || asOf ? { amount, asOf } : null;
}

function readTransaction(node: OfxNode): OfxTransaction {
  return {
    date: normalizeOfxDate(childText(node, "DTPOSTED")),
    type: childText(node, "TRNTYPE"),
    amount: childText(node, "TRNAMT"),
    fitId: childText(node, "FITID"),
    name: childText(node, "NAME"),
    memo: childText(node, "MEMO"),
    checkNumber: childText(node, "CHECKNUM"),
  };
}

const STATEMENT_KINDS: Record<string, OfxStatementKind> = {
  STMTRS: "bank",
  CCSTMTRS: "credit-card",
  INVSTMTRS: "investment",
};

function readStatement(node: OfxNode, kind: OfxStatementKind, index: number): OfxStatement {
  const account = kind === "bank" ? child(node, "BANKACCTFROM")
    : kind === "credit-card" ? child(node, "CCACCTFROM")
    : child(node, "INVACCTFROM");
  const list = child(node, "BANKTRANLIST") ?? child(node, "INVTRANLIST");
  const transactions: OfxTransaction[] = [];
  const visit = (current: OfxNode): void => {
    if (current.name === "STMTTRN") transactions.push(readTransaction(current));
    else for (const item of current.children) visit(item);
  };
  if (list) visit(list);
  return {
    index,
    kind,
    currency: childText(node, "CURDEF"),
    accountId: childText(account, "ACCTID"),
    accountType: childText(account, "ACCTTYPE"),
    institutionId: childText(account, "BANKID") || childText(account, "BROKERID"),
    startDate: normalizeOfxDate(childText(list, "DTSTART")),
    endDate: normalizeOfxDate(childText(list, "DTEND")),
    ledgerBalance: readBalance(node, "LEDGERBAL"),
    availableBalance: readBalance(node, "AVAILBAL"),
    transactions,
  };
}

function collectStatements(root: OfxNode): OfxStatement[] {
  const statements: OfxStatement[] = [];
  const visit = (node: OfxNode): void => {
    const kind = STATEMENT_KINDS[node.name];
    if (kind) statements.push(readStatement(node, kind, statements.length));
    for (const child of node.children) visit(child);
  };
  visit(root);
  return statements;
}

function collectWarnings(root: OfxNode): string[] {
  const warnings: string[] = [];
  const visit = (node: OfxNode): void => {
    if (node.name === "STATUS") {
      const status = readStatus(node);
      const severity = status?.severity.toUpperCase() ?? "";
      if (status && severity && severity !== "INFO") {
        const detail = status.message ? `: ${status.message}` : "";
        warnings.push(`Status ${status.code || "?"} (${status.severity})${detail}`);
      }
    }
    for (const child of node.children) visit(child);
  };
  visit(root);
  return warnings;
}

function readVersion(source: string): string {
  const pi = /<\?OFX[^>]*\bVERSION\s*=\s*"([^"]+)"/i.exec(source);
  if (pi) return pi[1];
  const header = /^\s*VERSION\s*:\s*(\S+)/im.exec(source);
  return header?.[1] ?? "";
}

export function parseOfxDocument(source: string): OfxDocument {
  const root = parseOfxTree(source);
  if (!root) throw new ViewerError("invalid-file", "The file is not an OFX statement.");
  const sonrs = (function find(node: OfxNode): OfxNode | undefined {
    if (node.name === "SONRS") return node;
    for (const item of node.children) {
      const found = find(item);
      if (found) return found;
    }
    return undefined;
  })(root);
  const fi = child(sonrs, "FI");
  return {
    version: readVersion(source),
    statements: collectStatements(root),
    warnings: collectWarnings(root),
    signOn: readStatus(child(sonrs, "STATUS")),
    organization: childText(fi, "ORG"),
    financialId: childText(fi, "FID"),
    serverDate: normalizeOfxDate(childText(sonrs, "DTSERVER")),
  };
}

import { ViewerError, selectMessages, readStreamBounded, type Locale, type ViewerOpenProgress, abortError } from "@anyfile/viewer-protocol";

import type {
  MailAddress,
  MailAttachment,
  MailMessage,
  MailMessageHeaders,
  MessageRange,
  MessageSource,
} from "./types";

/** Messages larger than this (headers + body window) are read up to the cap and flagged truncated. */
export const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
/** Upper bound on the archive size we are willing to index in one pass. */
export const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
const SCAN_CHUNK = 512 * 1024;
/** How much of a message body we decode for display. */
const BODY_BUDGET = 1024 * 1024;

const FROM_MAGIC = [0x46, 0x72, 0x6f, 0x6d, 0x20]; // "From "

function isAbort(error: unknown) {
  return (error as { name?: string } | null)?.name === "AbortError";
}

/**
 * Locate every `From `-separated message boundary. A separator must sit at the start of a
 * line and (per mbox/mboxo convention) follow a blank line, so quoted `From ` lines inside a
 * body are not mistaken for new messages.
 */
export async function indexMbox(
  source: MessageSource,
  signal: AbortSignal,
  reportProgress: (progress: ViewerOpenProgress) => void,
): Promise<MessageRange[]> {
  const ranges: MessageRange[] = [];
  let offset = 0;
  let line = 1;
  let atBoundary = true; // start of file counts as a message boundary
  let pending: MessageRange | undefined;
  let carry: Uint8Array = new Uint8Array(0);

  while (offset < source.size) {
    if (signal.aborted) throw abortError();
    const length = Math.min(SCAN_CHUNK, source.size - offset);
    const chunk = await source.read(offset, length, signal);
    const buffer = carry.length ? concat(carry, chunk) : chunk;
    const baseOffset = offset - carry.length;

    let index = 0;
    while (index < buffer.length) {
      const newline = buffer.indexOf(0x0a, index);
      if (newline === -1) break; // partial line, keep as carry
      const lineStart = index;
      const lineBytes = buffer.subarray(lineStart, newline);
      const next = newline + 1;
      if (atBoundary && startsWithFrom(lineBytes)) {
        const absStart = baseOffset + lineStart;
        if (pending) {
          pending = { ...pending, end: absStart };
          ranges.push(pending);
        }
        pending = { start: absStart, end: source.size, line, separator: decodeAscii(lineBytes).replace(/\r$/, "") };
      }
      atBoundary = lineBytes.length === 0 || isFromLine(lineBytes);
      line += 1;
      index = next;
    }

    // Carry the unterminated tail of the chunk into the next read.
    const consumed = index;
    carry = buffer.subarray(consumed);
    offset += chunk.length;
    if (carry.length > SCAN_CHUNK) {
      // A single line longer than a chunk: flush it defensively so carry cannot grow unbounded.
      carry = new Uint8Array(0);
    }
    reportProgress({ stage: "reading", loaded: Math.min(offset, source.size), total: source.size });
  }
  if (pending) ranges.push({ ...pending, end: source.size });
  return ranges;
}

function startsWithFrom(bytes: Uint8Array) {
  if (bytes.length < FROM_MAGIC.length) return false;
  for (let i = 0; i < FROM_MAGIC.length; i += 1) if (bytes[i] !== FROM_MAGIC[i]) return false;
  return true;
}

function isFromLine(bytes: Uint8Array) {
  return startsWithFrom(bytes);
}

function concat(a: Uint8Array, b: Uint8Array) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function decodeAscii(bytes: Uint8Array) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

/** Read the raw text of one message (separator line stripped), bounded by MAX_MESSAGE_BYTES. */
async function readMessageBytes(source: MessageSource, range: MessageRange, signal: AbortSignal) {
  const from = range.separator ? range.start + range.separator.length : range.start;
  const available = range.end - from;
  const length = Math.min(available, MAX_MESSAGE_BYTES);
  const bytes = length > 0 ? await source.read(from, length, signal) : new Uint8Array(0);
  return { bytes, truncated: available > length };
}

/** Split a message's raw bytes into header block and body bytes at the first blank line. */
function splitHeaderBody(bytes: Uint8Array) {
  let headerEnd = bytes.length;
  let bodyStart = bytes.length;
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] !== 0x0a) continue;
    // blank line = \n immediately followed by \n
    if (i + 1 < bytes.length && bytes[i + 1] === 0x0a) {
      headerEnd = i;
      bodyStart = i + 2;
      break;
    }
    // \r\n\r\n
    if (bytes[i + 1] === 0x0d && bytes[i + 2] === 0x0a) {
      headerEnd = i;
      bodyStart = i + 3;
      break;
    }
  }
  return { headerBytes: bytes.subarray(0, headerEnd), bodyBytes: bytes.subarray(bodyStart) };
}

/** Parse header lines, unfolding continuation lines (leading space/tab). */
export function parseHeaders(headerText: string): [string, string][] {
  const lines = headerText.split(/\r?\n/);
  const out: [string, string][] = [];
  for (const line of lines) {
    if (line.length === 0) continue;
    if ((line[0] === " " || line[0] === "\t") && out.length > 0) {
      const [name, value] = out[out.length - 1];
      out[out.length - 1] = [name, `${value} ${line.trim()}`];
      continue;
    }
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    out.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  }
  return out;
}

export function headerValue(headers: readonly [string, string][], name: string) {
  const lower = name.toLowerCase();
  for (const [key, value] of headers) if (key.toLowerCase() === lower) return value;
  return undefined;
}

function decodeHeaderValue(value: string | undefined): string | undefined {
  if (!value) return undefined;
  // RFC 2047 encoded-word: =?charset?B|Q?text?=
  return value.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_match, charset: string, encoding: string, text: string) => {
    try {
      const bytes = encoding.toUpperCase() === "B"
        ? base64ToBytes(text)
        : qToBytes(text);
      return decodeCharset(bytes, charset);
    } catch {
      return text;
    }
  });
}

export function parseAddressList(value: string | undefined): MailAddress[] {
  if (!value) return [];
  const decoded = decodeHeaderValue(value) ?? value;
  return decoded.split(",").map((part) => {
    const angled = part.match(/^(.*)<([^>]+)>\s*$/);
    if (angled) {
      const name = angled[1].trim().replace(/^"|"$/g, "");
      return name ? { name, address: angled[2].trim() } : { address: angled[2].trim() };
    }
    return { address: part.trim() };
  }).filter((entry) => entry.address.length > 0);
}

function base64ToBytes(text: string) {
  const binary = atob(text.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function qToBytes(text: string) {
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === "_") out.push(0x20);
    else if (char === "=" && /^[0-9A-Fa-f]{2}$/.test(text.slice(i + 1, i + 3))) {
      out.push(parseInt(text.slice(i + 1, i + 3), 16));
      i += 2;
    } else out.push(char.charCodeAt(0));
  }
  return new Uint8Array(out);
}

function decodeCharset(bytes: Uint8Array, charset = "utf-8") {
  const normalized = charset.toLowerCase().replace(/["']/g, "").trim();
  const label = normalized === "us-ascii" ? "utf-8" : normalized;
  try {
    return new TextDecoder(label, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }
}

/** Decode quoted-printable body bytes into raw bytes. */
export function decodeQuotedPrintable(bytes: Uint8Array) {
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i];
    if (byte === 0x3d) { // '='
      if (bytes[i + 1] === 0x0d && bytes[i + 2] === 0x0a) { i += 2; continue; }
      if (bytes[i + 1] === 0x0a) { i += 1; continue; }
      const hex = decodeAscii(bytes.subarray(i + 1, i + 3));
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) { out.push(parseInt(hex, 16)); i += 2; continue; }
    }
    out.push(byte);
  }
  return new Uint8Array(out);
}

function parseContentType(value: string | undefined) {
  if (!value) return { mimeType: "text/plain", params: {} as Record<string, string>, boundary: undefined as string | undefined };
  const semi = value.indexOf(";");
  const mimeType = (semi === -1 ? value : value.slice(0, semi)).trim().toLowerCase() || "text/plain";
  const params: Record<string, string> = {};
  const rest = semi === -1 ? "" : value.slice(semi + 1);
  for (const part of splitParams(rest)) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    let val = part.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    params[key] = val;
  }
  return { mimeType, params, boundary: params.boundary };
}

function splitParams(text: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    if (char === ";" && !quoted) { if (current.trim()) parts.push(current.trim()); current = ""; continue; }
    current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function decodeTransfer(bytes: Uint8Array, encoding: string | undefined) {
  const value = (encoding ?? "").toLowerCase();
  if (value === "base64") {
    const text = decodeAscii(bytes).replace(/\s+/g, "");
    try { return base64ToBytes(text); } catch { return bytes; }
  }
  if (value === "quoted-printable") return decodeQuotedPrintable(bytes);
  return bytes;
}

function stripHtml(html: string) {
  const withoutHead = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ");
  const withBreaks = withoutHead.replace(/<\/(p|div|br|tr|li|h[1-6])>/gi, "\n").replace(/<br\s*\/?>/gi, "\n");
  const text = withBreaks.replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(text).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function decodeHtmlEntities(text: string) {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (m, name: string) => named[name.toLowerCase()] ?? m);
}

interface BodyResult {
  readonly text: string;
  readonly attachments: MailAttachment[];
  /** Decoded bytes of each attachment, parallel to {@link attachments}. */
  readonly attachmentData: Uint8Array[];
}

/** Recursively walk a MIME tree collecting the best text body and the attachment list. */
function extractBody(
  contentType: ReturnType<typeof parseContentType>,
  disposition: string | undefined,
  transferEncoding: string | undefined,
  bytes: Uint8Array,
  depth: number,
): BodyResult {
  if (depth > 8) return { text: "", attachments: [], attachmentData: [] };
  const charset = contentType.params.charset;

  if (contentType.mimeType.startsWith("multipart/") && contentType.boundary) {
    const parts = splitMultipart(bytes, contentType.boundary);
    const texts: string[] = [];
    const attachments: MailAttachment[] = [];
    const attachmentData: Uint8Array[] = [];
    let html: string | undefined;
    for (const part of parts) {
      const headers = parseHeaders(decodeAscii(part.headerBytes));
      const ct = parseContentType(headerValue(headers, "content-type"));
      const disp = (headerValue(headers, "content-disposition") ?? "").trim();
      const te = headerValue(headers, "content-transfer-encoding");
      const nested = extractBody(ct, disp, te, part.bodyBytes, depth + 1);
      attachments.push(...nested.attachments);
      attachmentData.push(...nested.attachmentData);
      if (nested.text) {
        if (ct.mimeType === "text/html" && !html) html = nested.text;
        else texts.push(nested.text);
      }
    }
    if (texts.length > 0) return { text: texts.join("\n\n"), attachments, attachmentData };
    if (html) return { text: html, attachments, attachmentData };
    return { text: "", attachments, attachmentData };
  }

  const fileName = attachmentName(contentType, disposition);
  const isAttachment = /attachment/i.test(disposition ?? "") || (fileName !== undefined && !contentType.mimeType.startsWith("text/"));
  const decoded = decodeTransfer(bytes, transferEncoding);
  if (isAttachment) {
    return {
      text: "",
      attachments: [{ fileName, mimeType: contentType.mimeType, bytes: decoded.length }],
      attachmentData: [decoded],
    };
  }
  if (contentType.mimeType === "text/html") {
    return { text: stripHtml(decodeCharset(decoded, charset)), attachments: [], attachmentData: [] };
  }
  if (contentType.mimeType.startsWith("text/") || contentType.mimeType === "message/rfc822") {
    return { text: decodeCharset(decoded, charset), attachments: [], attachmentData: [] };
  }
  return {
    text: "",
    attachments: [{ fileName, mimeType: contentType.mimeType, bytes: decoded.length }],
    attachmentData: [decoded],
  };
}

function attachmentName(contentType: ReturnType<typeof parseContentType>, disposition: string | undefined) {
  const fromType = contentType.params.name;
  if (fromType) return fromType;
  const match = disposition ? /filename\*?=(?:"([^"]+)"|([^;]+))/i.exec(disposition) : null;
  if (!match) return undefined;
  return decodeHeaderValue(match[1] ?? match[2]?.trim()) ?? (match[1] ?? match[2]?.trim());
}

function splitMultipart(bytes: Uint8Array, boundary: string) {
  const delimiter = new TextEncoder().encode(`--${boundary}`);
  const sections: { headerBytes: Uint8Array; bodyBytes: Uint8Array }[] = [];
  const boundaries = findAll(bytes, delimiter);
  for (let i = 0; i < boundaries.length - 1; i += 1) {
    // A boundary immediately followed by `--` is the closing delimiter; stop here.
    const after = boundaries[i] + delimiter.length;
    if (bytes[after] === 0x2d && bytes[after + 1] === 0x2d) break;
    let start = after;
    // Skip the rest of the boundary line (transport padding and CRLF).
    while (start < bytes.length && bytes[start] !== 0x0a) start += 1;
    start += 1;
    let end = boundaries[i + 1];
    // Trim the CRLF that precedes the next delimiter.
    if (end > start && bytes[end - 1] === 0x0a) end -= 1;
    if (end > start && bytes[end - 1] === 0x0d) end -= 1;
    const { headerBytes, bodyBytes } = splitHeaderBody(bytes.subarray(start, end));
    sections.push({ headerBytes, bodyBytes });
  }
  return sections;
}

function findAll(haystack: Uint8Array, needle: Uint8Array): number[] {
  const found: number[] = [];
  const last = haystack.length - needle.length;
  for (let i = 0; i <= last; i += 1) {
    if (haystack[i] !== needle[0]) continue;
    let match = true;
    for (let j = 1; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) { match = false; break; }
    }
    if (match) found.push(i);
  }
  return found;
}

function parseMessageParts(bytes: Uint8Array, bodyLimit?: number) {
  const { headerBytes, bodyBytes } = splitHeaderBody(bytes);
  const headers = parseHeaders(new TextDecoder("utf-8", { fatal: false }).decode(headerBytes));
  const contentType = parseContentType(headerValue(headers, "content-type"));
  const disposition = headerValue(headers, "content-disposition");
  const transferEncoding = headerValue(headers, "content-transfer-encoding");
  const bodySlice = bodyLimit === undefined ? bodyBytes : bodyBytes.subarray(0, Math.min(bodyBytes.length, bodyLimit));
  return { headers, bodyBytes, body: extractBody(contentType, disposition, transferEncoding, bodySlice, 0) };
}

export async function readMessage(
  source: MessageSource,
  range: MessageRange,
  signal: AbortSignal,
): Promise<MailMessage> {
  const { bytes, truncated } = await readMessageBytes(source, range, signal);
  const { headers, bodyBytes, body } = parseMessageParts(bytes, BODY_BUDGET);

  const summary: MailMessageHeaders = {
    date: decodeHeaderValue(headerValue(headers, "date")),
    from: decodeHeaderValue(headerValue(headers, "from")),
    to: decodeHeaderValue(headerValue(headers, "to")),
    cc: decodeHeaderValue(headerValue(headers, "cc")),
    subject: decodeHeaderValue(headerValue(headers, "subject")),
    messageId: headerValue(headers, "message-id"),
    contentType: headerValue(headers, "content-type"),
    inReplyTo: headerValue(headers, "in-reply-to"),
    replyTo: decodeHeaderValue(headerValue(headers, "reply-to")),
    listId: headerValue(headers, "list-id"),
  };

  return {
    headers,
    summary,
    body: body.text.slice(0, BODY_BUDGET),
    attachments: body.attachments,
    truncated: truncated || bodyBytes.length > BODY_BUDGET,
  };
}

/**
 * Reads one decoded attachment of a message. Returns `undefined` when the index is out of range.
 * Unlike {@link readMessage} the body window is not truncated to BODY_BUDGET, so attachments
 * bigger than 1 MiB decode from the full message (itself capped by MAX_MESSAGE_BYTES).
 */
export async function readAttachment(
  source: MessageSource,
  range: MessageRange,
  index: number,
  signal: AbortSignal,
): Promise<{ readonly attachment: MailAttachment; readonly bytes: Uint8Array } | undefined> {
  const { bytes } = await readMessageBytes(source, range, signal);
  const { body } = parseMessageParts(bytes);
  if (index < 0 || index >= body.attachments.length) return undefined;
  return { attachment: body.attachments[index], bytes: body.attachmentData[index] };
}

/** File-backed {@link MessageSource}; reuses lazy `Blob.slice()` so nothing is fully buffered. */
export function fileMessageSource(file: Blob): MessageSource {
  return {
    size: file.size,
    async read(offset, length, signal) {
      if (signal?.aborted) throw abortError();
      const slice = file.slice(offset, offset + length);
      return readStreamBounded(slice.stream(), length, signal);
    },
  };
}

export function assertArchiveSize(size: number, locale: Locale) {
  const message = selectMessages(locale, {
    en: { limit: "The mailbox exceeds the 512 MiB safe indexing limit." },
    "zh-CN": { limit: "邮箱超过 512 MiB 的安全索引上限。" },
  }).limit;
  if (size >= MAX_ARCHIVE_BYTES) throw new ViewerError("resource-limit", message, { cause: size });
}

/** Aggregate statistics for the archive summary; reads each message once. */
export async function collectStats(ranges: readonly MessageRange[], source: MessageSource, signal: AbortSignal) {
  const fromCounts = new Map<string, number>();
  let minDate: Date | undefined;
  let maxDate: Date | undefined;
  let subjectCount = 0;
  let withAttachments = 0;
  let totalAttachments = 0;
  for (const range of ranges) {
    if (signal.aborted) throw abortError();
    const message = await readMessage(source, range, signal);
    const address = parseAddressList(message.summary.from)[0]?.address ?? "(unknown)";
    fromCounts.set(address, (fromCounts.get(address) ?? 0) + 1);
    if (message.summary.subject) subjectCount += 1;
    if (message.attachments.length > 0) withAttachments += 1;
    totalAttachments += message.attachments.length;
    const date = parseDate(message.summary.date);
    if (date) {
      if (!minDate || date < minDate) minDate = date;
      if (!maxDate || date > maxDate) maxDate = date;
    }
  }
  const fromAddresses = [...fromCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([address, count]) => ({ address, count }));
  return {
    messageCount: ranges.length,
    firstDate: minDate?.toISOString(),
    lastDate: maxDate?.toISOString(),
    fromAddresses,
    subjectCount,
    withAttachments,
    totalAttachments,
  };
}

export function parseDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/\([^)]*\)/g, "").trim();
  const time = Date.parse(cleaned);
  return Number.isNaN(time) ? undefined : new Date(time);
}

export interface MessageSummaryRow {
  readonly index: number;
  readonly sender: string;
  readonly senderAddress: string;
  readonly subject: string;
  readonly date?: string;
  readonly time?: number;
  readonly attachments: number;
}

/** Header-only scan of every message (bounded body budget) for list rendering and filtering. */
export async function scanHeaders(
  ranges: readonly MessageRange[],
  source: MessageSource,
  signal: AbortSignal,
): Promise<MessageSummaryRow[]> {
  const rows: MessageSummaryRow[] = [];
  for (let index = 0; index < ranges.length; index += 1) {
    if (signal.aborted) throw abortError();
    const message = await readMessage(source, ranges[index], signal);
    const first = parseAddressList(message.summary.from)[0];
    const date = message.summary.date;
    rows.push({
      index,
      sender: first?.name || first?.address || "",
      senderAddress: first?.address ?? "",
      subject: message.summary.subject ?? "",
      date,
      time: parseDate(date)?.getTime(),
      attachments: message.attachments.length,
    });
  }
  return rows;
}

export { isAbort };

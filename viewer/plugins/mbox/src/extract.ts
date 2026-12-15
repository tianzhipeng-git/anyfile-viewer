import {
  AgentError,
  abortError,
  isViewerAbortError,
  paginateText,
  parsePositionCursor,
  renderMarkdownTablePage,
  ViewerError,
  type ExtractContext,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
} from "@anyfile/viewer-protocol";

import {
  assertArchiveSize,
  collectStats,
  fileMessageSource,
  indexMbox,
  parseAddressList,
  parseDate,
  readAttachment,
  readMessage,
} from "./parse";
import type { MessageRange, MessageSource } from "./types";

const PLUGIN_ID = "mbox-archive";
const MAX_MESSAGE_TARGETS = 50;
const STATS_MESSAGE_LIMIT = 2000;
const BODY_LIMIT = 16 * 1024;

interface Loaded {
  readonly ranges: readonly MessageRange[];
  readonly source: MessageSource;
}

async function load(context: ExtractContext): Promise<Loaded> {
  if (context.signal.aborted) throw abortError();
  try {
    assertArchiveSize(context.file.size, "en");
    const source = fileMessageSource(context.file);
    const ranges = await indexMbox(source, context.signal, () => {});
    if (ranges.length === 0) throw new Error("No mbox message found.");
    return { ranges, source };
  } catch (error) {
    if (isViewerAbortError(error)) throw error;
    const code = error instanceof ViewerError && error.code === "resource-limit" ? "resource-limit" : "invalid-file";
    throw new AgentError(code, error instanceof Error ? error.message : "Failed to parse mbox archive.", {
      pluginId: PLUGIN_ID,
      cause: error,
    });
  }
}

function messageRow(range: MessageRange, index: number, message: Awaited<ReturnType<typeof readMessage>>): string[] {
  const sender = parseAddressList(message.summary.from)[0]?.address ?? "";
  const date = parseDate(message.summary.date)?.toISOString() ?? message.summary.date ?? "";
  const subject = (message.summary.subject ?? "").slice(0, 120);
  return [String(index), date, sender, subject, String(message.attachments.length)];
}

const extractor: StructuredExtractor = {
  async inspect(context) {
    const { ranges, source } = await load(context);
    let stats: Awaited<ReturnType<typeof collectStats>> | undefined;
    if (ranges.length <= STATS_MESSAGE_LIMIT) stats = await collectStats(ranges, source, context.signal);
    const targets = ranges.slice(0, MAX_MESSAGE_TARGETS).map((_range, index) => ({
      id: `message:${index}`,
      title: `Message ${index + 1}`,
      kind: "entry",
    }));
    return {
      metadata: {
        messageCount: ranges.length,
        firstDate: stats?.firstDate ?? null,
        lastDate: stats?.lastDate ?? null,
        topSenders: stats?.fromAddresses ?? [],
        withAttachments: stats?.withAttachments ?? null,
        totalAttachments: stats?.totalAttachments ?? null,
      },
      targets: [{ id: "messages", title: "Messages", kind: "table", size: ranges.length }, ...targets],
      targetsTruncated: ranges.length > MAX_MESSAGE_TARGETS,
    };
  },

  async read(context, params) {
    const { ranges, source } = await load(context);
    const target = params.target ?? "messages";
    if (target === "messages") return messagesTable(ranges, source, params, context.signal);
    const match = /^message:(\d+)$/.exec(target);
    if (!match) throw new AgentError("target-not-found", `Unknown mbox target: "${target}".`, { pluginId: PLUGIN_ID });
    const index = Number(match[1]);
    if (index < 0 || index >= ranges.length) throw new AgentError("target-not-found", `Message ${index} not found.`, { pluginId: PLUGIN_ID });
    return messageDetail(ranges[index], index, source, params, context.signal);
  },

  async openEntry(context, params) {
    const { ranges, source } = await load(context);
    const match = /^attachment:(\d+):(\d+)$/.exec(params.entry);
    if (!match) {
      throw new AgentError("target-not-found", `Invalid mbox attachment entry: "${params.entry}".`, { pluginId: PLUGIN_ID });
    }
    const messageIndex = Number(match[1]);
    const attachmentIndex = Number(match[2]);
    if (messageIndex < 0 || messageIndex >= ranges.length) {
      throw new AgentError("target-not-found", `Message ${messageIndex} not found.`, { pluginId: PLUGIN_ID });
    }
    const found = await readAttachment(source, ranges[messageIndex], attachmentIndex, context.signal);
    if (!found) {
      throw new AgentError("target-not-found", `Attachment ${attachmentIndex} not found in message ${messageIndex}.`, { pluginId: PLUGIN_ID });
    }
    if (found.bytes.byteLength > params.maxBytes) {
      throw new AgentError(
        "resource-limit",
        `Attachment exceeds the ${params.maxBytes} byte extraction limit.`,
        { pluginId: PLUGIN_ID },
      );
    }
    const name = found.attachment.fileName ?? `attachment-${attachmentIndex}`;
    return {
      name,
      bytes: found.bytes,
      ...(found.attachment.mimeType ? { mimeType: found.attachment.mimeType } : {}),
    };
  },
};

async function messagesTable(ranges: readonly MessageRange[], source: MessageSource, params: ReadParams, signal: AbortSignal): Promise<ReadResult> {
  const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
  const needle = params.filter?.trim().toLowerCase();
  const slice = ranges.slice(start, start + 200);
  const rows: (string[] | null)[] = [];
  for (let offset = 0; offset < slice.length; offset += 1) {
    const index = start + offset;
    const message = await readMessage(source, slice[offset], signal);
    const row = messageRow(slice[offset], index, message);
    rows.push(!needle || row.some((cell) => cell.toLowerCase().includes(needle)) ? row : null);
  }
  const result = renderMarkdownTablePage({
    columns: ["#", "date", "from", "subject", "attachments"],
    rows,
    start,
    maxBytes: params.maxBytes,
    cursorPrefix: "row:",
    hasMoreAfter: () => start + slice.length < ranges.length,
  });
  return needle ? { ...result, filterApplied: true } : result;
}

async function messageDetail(range: MessageRange, index: number, source: MessageSource, params: ReadParams, signal: AbortSignal): Promise<ReadResult> {
  const message = await readMessage(source, range, signal);
  const body = message.body.slice(0, BODY_LIMIT);
  const lines: string[] = [];
  lines.push(`Subject: ${message.summary.subject ?? "(none)"}`);
  lines.push(`From: ${message.summary.from ?? "(unknown)"}`);
  if (message.summary.to) lines.push(`To: ${message.summary.to}`);
  if (message.summary.cc) lines.push(`Cc: ${message.summary.cc}`);
  lines.push(`Date: ${message.summary.date ?? "(none)"}`);
  if (message.summary.messageId) lines.push(`Message-ID: ${message.summary.messageId}`);
  lines.push("");
  if (message.attachments.length > 0) {
    lines.push("Attachments:");
    for (const [attachmentIndex, attachment] of message.attachments.entries()) {
      const entryId = `attachment:${index}:${attachmentIndex}`;
      lines.push(
        `- \`${entryId}\` — ${attachment.fileName ?? attachment.mimeType ?? "attachment"} (${attachment.mimeType ?? "unknown"}, ${attachment.bytes} bytes)`,
      );
    }
    lines.push("");
  }
  lines.push("Body:");
  lines.push(body);
  if (message.body.length > BODY_LIMIT) lines.push(`\n[body truncated to ${BODY_LIMIT} bytes]`);
  const result = paginateText(lines.join("\n"), params.cursor, params.maxBytes, "markdown", PLUGIN_ID);
  return params.filter?.trim() ? { ...result, filterApplied: false } : result;
}

export default extractor;

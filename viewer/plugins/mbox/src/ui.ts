import { selectMessages, type Locale } from "@anyfile/viewer-protocol";
import {
  createDataTable,
  createFilterInput,
  createInspectorShell,
  createKeyValueList,
  createPager,
  createSection,
  el,
  formatBytes,
  viewerTheme,
} from "@anyfile/viewer-ui";

import { parseDate, readMessage, type MessageSummaryRow } from "./parse";
import type { MailMessage, MessageRange, MessageSource } from "./types";

const PAGE_SIZE = 100;
const BODY_PREVIEW = 128 * 1024;

type Copy = ReturnType<typeof copyFor>;

function copyFor(locale: Locale) {
  return selectMessages(locale, { "zh-CN": {
    messages: "邮件", attachments: "附件", firstDate: "最早", lastDate: "最晚",
    filter: "筛选发件人、主题或收件人", previous: "上一页", next: "下一页", empty: "没有匹配的邮件",
    noSubject: "(无主题)", unknownSender: "(未知发件人)", loadFailed: "无法解析这封邮件。",
    overview: "概览", headers: "邮件头", body: "正文", attachmentList: "附件清单", noData: "无",
    from: "发件人", to: "收件人", cc: "抄送", date: "日期", subject: "主题", messageId: "消息 ID",
    replyTo: "回复地址", inReplyTo: "回复自", listId: "邮件列表", contentType: "内容类型",
    name: "文件名", type: "类型", size: "大小", truncated: "内容过长，已截断显示。",
    partialIndex: "归档邮件过多，仅索引前 {n} 封。",
  }, en: {
    messages: "Messages", attachments: "Attachments", firstDate: "Earliest", lastDate: "Latest",
    filter: "Filter sender, subject, or recipient", previous: "Previous", next: "Next", empty: "No matching messages",
    noSubject: "(no subject)", unknownSender: "(unknown sender)", loadFailed: "This message could not be parsed.",
    overview: "Overview", headers: "Headers", body: "Body", attachmentList: "Attachments", noData: "None",
    from: "From", to: "To", cc: "Cc", date: "Date", subject: "Subject", messageId: "Message-ID",
    replyTo: "Reply-To", inReplyTo: "In-Reply-To", listId: "List-Id", contentType: "Content type",
    name: "Name", type: "Type", size: "Size", truncated: "Content is long and was truncated.",
    partialIndex: "This archive is large; only the first {n} messages are indexed.",
  } });
}

function formatDate(date: string | undefined, locale: string) {
  const parsed = parseDate(date);
  return parsed ? parsed.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) : (date ?? "—");
}

function pairsSection(title: string, pairs: { label: string; value: string }[], copy: Copy) {
  const content = pairs.length === 0
    ? el("p", "anyfile-inspector__muted", copy.noData)
    : createKeyValueList(pairs);
  return createSection(title, content, { headingLevel: 3, className: "anyfile-mbox-viewer__section" });
}

function renderMessage(host: HTMLElement, message: MailMessage, locale: string, copy: Copy) {
  const overview = pairsSection(copy.overview, [
    { label: copy.subject, value: message.summary.subject ?? copy.noSubject },
    { label: copy.from, value: message.summary.from ?? copy.unknownSender },
    { label: copy.to, value: message.summary.to ?? "—" },
    { label: copy.cc, value: message.summary.cc ?? "—" },
    { label: copy.date, value: formatDate(message.summary.date, locale) },
    { label: copy.contentType, value: message.summary.contentType ?? "—" },
  ], copy);

  const headerPairs = message.headers.map(([name, value]) => ({ label: name, value }));
  const headers = pairsSection(copy.headers, headerPairs, copy);

  const bodyPreview = message.body.slice(0, BODY_PREVIEW);
  const body = createSection(copy.body, [
    bodyPreview.trim().length === 0 ? el("p", "anyfile-inspector__muted", copy.noData) : el("pre", "anyfile-inspector__code", bodyPreview),
    message.truncated ? el("p", "anyfile-inspector__note", copy.truncated) : null,
  ], { headingLevel: 3, className: "anyfile-mbox-viewer__section" });

  const attachmentSection = createSection(
    `${copy.attachmentList} (${message.attachments.length.toLocaleString(locale)})`,
    message.attachments.length === 0
      ? el("p", "anyfile-inspector__muted", copy.noData)
      : createKeyValueList(message.attachments.map((attachment) => ({
        label: attachment.fileName ?? attachment.mimeType ?? copy.name,
        value: `${attachment.mimeType ?? "—"} · ${formatBytes(attachment.bytes, locale, { maximumFractionDigits: 1 })}`,
      }))),
    { headingLevel: 3, className: "anyfile-mbox-viewer__section" },
  );

  host.replaceChildren(overview, body, attachmentSection, headers);
}

const extraStyles = `
  .anyfile-mbox-viewer .anyfile-inspector__body--split { grid-template-columns:minmax(420px,1.05fr) minmax(340px,.95fr); }
  .anyfile-mbox-viewer .anyfile-inspector__sidebar { padding:0; }
  .anyfile-mbox-viewer .anyfile-inspector__viewport { padding:4px 18px 24px; }
  .anyfile-mbox-viewer__table { table-layout:fixed; }
  .anyfile-mbox-viewer__sender { font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; display:block; }
  .anyfile-mbox-viewer__subject { display:block; width:100%; overflow:hidden; border:0; padding:0; background:transparent; color:inherit; cursor:pointer; font:inherit; text-align:start; text-overflow:ellipsis; white-space:nowrap; }
  .anyfile-mbox-viewer__section { margin:0; padding:12px 0; border-bottom:1px solid ${viewerTheme.border}; }
`;

export interface MboxViewInit {
  readonly fileName: string;
  readonly ranges: readonly MessageRange[];
  readonly rows: readonly MessageSummaryRow[];
  readonly source: MessageSource;
  readonly locale: Locale;
  readonly totalMessages: number;
  readonly firstDate?: string;
  readonly lastDate?: string;
  readonly totalAttachments: number;
  readonly signal: AbortSignal;
}

export function createMboxView(init: MboxViewInit) {
  const { fileName, ranges, rows, source, locale, signal } = init;
  const copy = copyFor(locale);

  const stats = [
    `${init.totalMessages.toLocaleString(locale)} ${copy.messages}`,
    `${init.totalAttachments.toLocaleString(locale)} ${copy.attachments}`,
    init.firstDate ? `${copy.firstDate}: ${formatDate(init.firstDate, locale)}` : "",
    init.lastDate ? `${copy.lastDate}: ${formatDate(init.lastDate, locale)}` : "",
  ].filter(Boolean);

  const shell = createInspectorShell({
    className: "anyfile-mbox-viewer",
    title: fileName,
    stats,
    layout: "split",
    extraStyles,
  });

  const table = createDataTable({
    className: "anyfile-mbox-viewer__table",
    columns: [
      { label: copy.date, width: "150px", nowrap: true },
      { label: copy.from, width: "180px", nowrap: true },
      { label: copy.subject },
    ],
    emptyMessage: copy.empty,
  });

  let page = 0;
  let visible: readonly MessageSummaryRow[] = rows;
  let selected: MessageSummaryRow | undefined = rows[0];
  let detailToken = 0;

  const pager = createPager({
    previousLabel: copy.previous,
    nextLabel: copy.next,
    onPageChange: (nextPage) => {
      page = nextPage;
      render();
    },
  });

  const renderDetail = async (row: MessageSummaryRow) => {
    const token = ++detailToken;
    try {
      const message = await readMessage(source, ranges[row.index], signal);
      if (signal.aborted || token !== detailToken) return;
      renderMessage(shell.viewport, message, locale, copy);
    } catch {
      if (signal.aborted) return;
      shell.viewport.replaceChildren(el("p", "anyfile-inspector__muted", copy.loadFailed));
    }
  };

  const render = () => {
    const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
    page = Math.min(page, pageCount - 1);
    const start = page * PAGE_SIZE;
    const slice = visible.slice(start, start + PAGE_SIZE);
    table.setRows(slice.map((row) => {
      const subjectText = row.subject || copy.noSubject;
      const subject = el("button", { className: "anyfile-mbox-viewer__subject", title: subjectText, attrs: { type: "button" } }, subjectText);
      const sender = el("span", "anyfile-mbox-viewer__sender", row.sender || copy.unknownSender);
      return {
        className: "anyfile-mbox-viewer__row",
        interactive: true,
        selected: row === selected,
        dataset: { messageIndex: String(row.index) },
        cells: [row.date ? formatDate(row.date, locale) : "—", sender, subject],
      };
    }));
    if (selected) void renderDetail(selected);
    pager.update({ page, pageSize: PAGE_SIZE, total: visible.length });
  };

  const filter = createFilterInput({
    placeholder: copy.filter,
    dataset: { mboxFilter: "" },
    onInput: (query) => {
      visible = !query ? rows : rows.filter((row) =>
        [row.sender, row.senderAddress, row.subject].some((value) => value.toLowerCase().includes(query)));
      page = 0;
      selected = visible[0];
      render();
    },
  });

  const onRowClick = (event: Event) => {
    const target = (event.target as Element).closest<HTMLElement>("[data-message-index]");
    if (!target || target.dataset.messageIndex === undefined) return;
    selected = visible.find((row) => row.index === Number(target.dataset.messageIndex));
    render();
  };
  table.tbody.addEventListener("click", onRowClick);

  shell.header.append(filter.input, pager.element);
  shell.sidebar!.append(table.element);
  if (init.rows.length < init.totalMessages) {
    shell.viewport.append(el("p", "anyfile-inspector__note", copy.partialIndex.replace("{n}", String(init.rows.length))));
  }
  shell.onDispose(() => {
    table.tbody.removeEventListener("click", onRowClick);
    filter.dispose();
    pager.dispose();
    table.dispose();
  });

  render();
  return { root: shell.root, dispose: () => shell.dispose() };
}

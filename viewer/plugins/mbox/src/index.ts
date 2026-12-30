import { ViewerError, abortError, localizeText, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { mboxManifest } from "./manifest";
import { assertArchiveSize, collectStats, fileMessageSource, indexMbox, scanHeaders } from "./parse";
import { createMboxView } from "./ui";

/** Compute archive-wide stats (dates, top senders, attachments) only up to this message count. */
const STATS_MESSAGE_LIMIT = 2000;

const MESSAGES = {
  reading: { en: "Reading mailbox…", "zh-CN": "正在读取邮箱…" },
  rendering: { en: "Preparing messages…", "zh-CN": "正在整理邮件…" },
  ready: { en: "Mailbox opened", "zh-CN": "邮箱已打开" },
  invalid: {
    en: "The file is damaged or is not a valid mbox archive.",
    "zh-CN": "文件已损坏，或内容不是有效的 mbox 归档。",
  },
} as const;

export const mboxViewer: FileViewerPlugin = createInspectorViewer({
  manifest: mboxManifest,
  messages: { ready: MESSAGES.ready, invalid: MESSAGES.invalid },
  async load({ file, locale, reportProgress, signal }) {
    assertArchiveSize(file.size, locale);
    reportProgress({
      stage: "reading",
      message: localizeText(MESSAGES.reading, locale),
      loaded: 0,
      total: file.size,
    });
    const source = fileMessageSource(file);
    const ranges = await indexMbox(source, signal, reportProgress);
    if (signal.aborted) throw abortError();
    if (ranges.length === 0) {
      throw new ViewerError("invalid-file", localizeText(MESSAGES.invalid, locale));
    }
    if (signal.aborted) throw abortError();

    // Scan message summaries up to the index limit so the list, filter and stats are complete.
    const indexedRanges = ranges.slice(0, STATS_MESSAGE_LIMIT);
    reportProgress({ stage: "rendering", message: localizeText(MESSAGES.rendering, locale) });
    const rows = await scanHeaders(indexedRanges, source, signal);
    if (signal.aborted) throw abortError();

    let stats: Awaited<ReturnType<typeof collectStats>> | undefined;
    if (ranges.length === indexedRanges.length) {
      stats = await collectStats(indexedRanges, source, signal);
    }
    return { source, ranges, indexedRanges, rows, stats };
  },
  render({ source, ranges, indexedRanges, rows, stats }, { file, locale, signal }) {
    return createMboxView({
      fileName: file.name,
      ranges: indexedRanges,
      rows,
      source,
      locale,
      signal,
      totalMessages: ranges.length,
      firstDate: stats?.firstDate,
      lastDate: stats?.lastDate,
      totalAttachments: stats?.totalAttachments ?? 0,
    });
  },
});

export { mboxManifest } from "./manifest";

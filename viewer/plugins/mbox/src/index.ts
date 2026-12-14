import {
  ViewerError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
  abortError,
} from "@anyfile/viewer-protocol";

import { mboxManifest } from "./manifest";
import { assertArchiveSize, collectStats, fileMessageSource, indexMbox, isAbort, scanHeaders } from "./parse";
import { createMboxView } from "./ui";

/** Compute archive-wide stats (dates, top senders, attachments) only up to this message count. */
const STATS_MESSAGE_LIMIT = 2000;

async function openMbox(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, locale, reportProgress, signal } = context;
  const copy = selectMessages(locale, {
    en: { reading: "Reading mailbox…", rendering: "Preparing messages…", ready: "Mailbox opened", invalid: "The file is damaged or is not a valid mbox archive." },
    "zh-CN": { reading: "正在读取邮箱…", rendering: "正在整理邮件…", ready: "邮箱已打开", invalid: "文件已损坏，或内容不是有效的 mbox 归档。" },
  });
  let view: ReturnType<typeof createMboxView> | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    view?.dispose();
  };

  try {
    assertArchiveSize(file.size, locale);
    reportProgress({ stage: "reading", message: copy.reading, loaded: 0, total: file.size });
    const source = fileMessageSource(file);
    const ranges = await indexMbox(source, signal, reportProgress);
    if (signal.aborted) throw abortError();
    if (ranges.length === 0) throw new ViewerError("invalid-file", copy.invalid);
    if (signal.aborted) throw abortError();

    // Scan message summaries up to the index limit so the list, filter and stats are complete.
    const indexedRanges = ranges.slice(0, STATS_MESSAGE_LIMIT);
    reportProgress({ stage: "rendering", message: copy.rendering });
    const rows = await scanHeaders(indexedRanges, source, signal);
    if (signal.aborted) throw abortError();

    let stats: Awaited<ReturnType<typeof collectStats>> | undefined;
    if (ranges.length === indexedRanges.length) stats = await collectStats(indexedRanges, source, signal);
    if (signal.aborted) throw abortError();

    view = createMboxView({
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
    if (signal.aborted) throw abortError();
    container.append(view.root);
    signal.addEventListener("abort", dispose, { once: true });
    reportProgress({ stage: "ready", message: copy.ready });
    return { dispose };
  } catch (error) {
    dispose();
    if (error instanceof ViewerError || isAbort(error)) throw error;
    throw new ViewerError("invalid-file", copy.invalid, { cause: error });
  }
}

export const mboxViewer: FileViewerPlugin = { manifest: mboxManifest, open: openMbox };
export { mboxManifest } from "./manifest";

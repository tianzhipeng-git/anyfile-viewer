import {
  ViewerError,
  abortError,
  isViewerAbortError,
  readBlob,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
} from "@anyfile/viewer-protocol";
import {
  formatSubtitleTime,
  MAX_SUBTITLE_BYTES,
  parseSubtitleBytes,
  type SubtitleCue,
  type SubtitleDocument,
} from "@anyfile/viewer-rendering/subtitles";
import {
  createDataTable,
  createFilterInput,
  createInspectorShell,
  createKeyValueList,
  createNotice,
  createPager,
  createTabBar,
  el,
  formatBytes,
} from "@anyfile/viewer-ui";

import { subtitleManifest } from "./manifest";

const PAGE_SIZE = 200;

function copyFor(locale: OpenViewerContext["locale"]) {
  return selectMessages(locale, {
    en: {
      reading: "Reading subtitle cues…",
      ready: "Subtitles opened",
      tooLarge: "This subtitle file exceeds the 32 MiB limit.",
      invalid: "The file is damaged or is not a supported text subtitle format.",
      empty: "No timed cues were found in this file.",
      tabCues: "Timed cues",
      tabTranscript: "Transcript",
      tabMetadata: "Metadata",
      filterPlaceholder: "Filter cues by text or speaker…",
      filterLabel: "Filter subtitle cues",
      previous: "Previous",
      next: "Next",
      colIndex: "#",
      colStart: "Start",
      colEnd: "End",
      colSpeaker: "Speaker",
      colText: "Text",
      noMatches: "No cues match this filter.",
      truncated: "Cue list truncated at 100,000 cues.",
      cuesBadge: (n: number) => `${n} cues`,
      duration: "Duration",
      format: "Format",
      fileSize: "File size",
      title: "Title",
      cueCount: "Cue count",
    },
    "zh-CN": {
      reading: "正在解析字幕时间轴…",
      ready: "字幕已打开",
      tooLarge: "字幕文件超过 32 MiB 上限。",
      invalid: "文件已损坏或不是受支持的文本字幕格式。",
      empty: "此文件中未找到有效的时间轴条目。",
      tabCues: "时间轴条目",
      tabTranscript: "纯文本",
      tabMetadata: "元数据",
      filterPlaceholder: "按字幕正文或说话人筛选…",
      filterLabel: "筛选字幕条目",
      previous: "上一页",
      next: "下一页",
      colIndex: "#",
      colStart: "开始",
      colEnd: "结束",
      colSpeaker: "说话人",
      colText: "内容",
      noMatches: "没有匹配的字幕条目。",
      truncated: "条目数超过 100,000 条上限，已截断显示。",
      cuesBadge: (n: number) => `${n} 条`,
      duration: "总时长",
      format: "格式",
      fileSize: "文件大小",
      title: "标题",
      cueCount: "条目数",
    },
  });
}

function renderDocument(
  container: HTMLElement,
  fileName: string,
  fileSize: number,
  doc: SubtitleDocument,
  locale: OpenViewerContext["locale"],
) {
  const copy = copyFor(locale);
  const shell = createInspectorShell({
    className: "anyfile-subtitle-viewer",
    title: doc.title ? `${fileName} — ${doc.title}` : fileName,
    subtitle: `${doc.formatLabel} · ${formatSubtitleTime(doc.durationSeconds)} · ${formatBytes(fileSize)}`,
    badges: [
      { text: doc.format.toUpperCase(), tone: "accent" },
      { text: copy.cuesBadge(doc.cues.length) },
    ],
    extraStyles: `
      .anyfile-subtitle-viewer__controls { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-bottom:10px; }
      .anyfile-subtitle-viewer__transcript { margin:0; white-space:pre-wrap; word-break:break-word; font:14px/1.7 var(--viewer-font-family,system-ui,sans-serif); padding:12px 14px; border:1px solid var(--viewer-border,#ddd); border-radius:8px; background:var(--viewer-surface,transparent); }
    `,
  });

  const hasSpeakers = doc.cues.some((cue) => Boolean(cue.speaker));
  let activeTab: "cues" | "transcript" | "metadata" = "cues";
  let filteredCues: readonly SubtitleCue[] = doc.cues;
  let pageIndex = 0;

  const contentHost = el("div");
  const filterInput = createFilterInput({
    placeholder: copy.filterPlaceholder,
    ariaLabel: copy.filterLabel,
    onInput(query) {
      filteredCues = query
        ? doc.cues.filter((cue) =>
            cue.text.toLowerCase().includes(query)
            || (cue.speaker?.toLowerCase().includes(query) ?? false))
        : doc.cues;
      pageIndex = 0;
      renderBody();
    },
  });
  shell.onDispose(() => filterInput.dispose());

  const pager = createPager({
    previousLabel: copy.previous,
    nextLabel: copy.next,
    onPageChange(nextPage) {
      pageIndex = nextPage;
      renderBody();
    },
  });
  shell.onDispose(() => pager.dispose());

  const renderBody = () => {
    contentHost.replaceChildren();
    if (doc.truncated) {
      contentHost.append(createNotice(copy.truncated, "warning"));
    }

    if (activeTab === "metadata") {
      const items = [
        { label: copy.format, value: doc.formatLabel },
        ...(doc.title ? [{ label: copy.title, value: doc.title }] : []),
        { label: copy.cueCount, value: String(doc.cues.length) },
        { label: copy.duration, value: formatSubtitleTime(doc.durationSeconds) },
        { label: copy.fileSize, value: formatBytes(fileSize) },
        ...doc.metadata.map(([label, value]) => ({ label, value })),
      ];
      contentHost.append(createKeyValueList(items));
      return;
    }

    if (doc.cues.length === 0) {
      contentHost.append(createNotice(copy.empty, "info"));
      return;
    }

    const totalPages = Math.max(1, Math.ceil(filteredCues.length / PAGE_SIZE));
    pageIndex = Math.min(pageIndex, totalPages - 1);
    const start = pageIndex * PAGE_SIZE;
    const slice = filteredCues.slice(start, start + PAGE_SIZE);

    const controls = el("div", "anyfile-subtitle-viewer__controls");
    controls.append(filterInput.input);
    if (totalPages > 1) {
      pager.update({ page: pageIndex, pageSize: PAGE_SIZE, total: filteredCues.length });
      controls.append(pager.element);
    }
    contentHost.append(controls);

    if (activeTab === "transcript") {
      if (slice.length === 0) {
        contentHost.append(createNotice(copy.noMatches, "info"));
      } else {
        const lines = slice.map((cue) =>
          `[${formatSubtitleTime(cue.startSeconds)}] ${cue.speaker ? `${cue.speaker}: ` : ""}${cue.text.replace(/\n/g, " ")}`,
        );
        contentHost.append(el("pre", "anyfile-subtitle-viewer__transcript", lines.join("\n")));
      }
      return;
    }

    const columns = [
      { label: copy.colIndex, align: "end" as const, mono: true, nowrap: true },
      { label: copy.colStart, mono: true, nowrap: true },
      { label: copy.colEnd, mono: true, nowrap: true },
      ...(hasSpeakers ? [{ label: copy.colSpeaker, nowrap: true }] : []),
      { label: copy.colText },
    ];
    const rows = slice.map((cue) => [
      String(cue.index),
      formatSubtitleTime(cue.startSeconds),
      formatSubtitleTime(cue.endSeconds),
      ...(hasSpeakers ? [cue.speaker ?? ""] : []),
      cue.text,
    ]);
    const table = createDataTable({ columns, rows, emptyMessage: copy.noMatches });
    contentHost.append(table.element);
  };

  const tabs = createTabBar<"cues" | "transcript" | "metadata">({
    items: [
      { id: "cues", label: `${copy.tabCues} (${doc.cues.length})` },
      { id: "transcript", label: copy.tabTranscript },
      { id: "metadata", label: copy.tabMetadata },
    ],
    activeId: activeTab,
    onChange(id) {
      activeTab = id;
      renderBody();
    },
  });
  shell.onDispose(() => tabs.dispose());

  shell.toolbar.append(tabs.element);
  shell.viewport.append(contentHost);
  renderBody();
  container.append(shell.root);
  return shell;
}

async function openSubtitle(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, locale, reportProgress, reportPreview, signal } = context;
  const copy = copyFor(locale);
  let shell: ReturnType<typeof createInspectorShell> | undefined;
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    shell?.dispose();
    shell = undefined;
  };

  try {
    if (signal.aborted) throw abortError();
    if (file.size > MAX_SUBTITLE_BYTES) {
      throw new ViewerError("resource-limit", copy.tooLarge);
    }
    reportProgress({ stage: "reading", message: copy.reading, loaded: 0, total: file.size });
    const bytes = await readBlob(file, signal);
    if (signal.aborted) throw abortError();
    let doc: SubtitleDocument;
    try {
      doc = parseSubtitleBytes(bytes, file.name);
    } catch (error) {
      throw new ViewerError("invalid-file", copy.invalid, { cause: error });
    }
    if (signal.aborted) throw abortError();
    signal.addEventListener("abort", dispose, { once: true });
    shell = renderDocument(container, file.name, file.size, doc, locale);
    reportProgress({ stage: "ready", message: copy.ready });
    reportPreview?.({ outcome: "success", kind: "structure" });
    return { dispose };
  } catch (error) {
    dispose();
    if (isViewerAbortError(error)) throw error;
    if (error instanceof ViewerError) throw error;
    throw new ViewerError("open-failed", copy.invalid, { cause: error });
  }
}

export const subtitleViewer: FileViewerPlugin = {
  manifest: subtitleManifest,
  open: openSubtitle,
};

export { subtitleManifest } from "./manifest";

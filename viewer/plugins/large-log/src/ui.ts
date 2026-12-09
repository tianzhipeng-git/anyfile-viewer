import {
  isViewerAbortError,
  selectMessages,
  type Locale,
  type ViewerController,
} from "@anyfile/viewer-protocol";

import {
  ENCODING_OPTIONS,
  createTextDecoder,
  detectLogLevel,
  formatByteSize,
  type LevelCounts,
  type LogLevel,
  type StreamFileMode,
} from "./format";
import { createLineInspector } from "./inspector";
import {
  compileSearchMatcher,
  type MatchedLineEntry,
} from "./search-engine";
import { ROW_HEIGHT, installLargeLogStyles } from "./styles";
import {
  decodeWindowRow,
  findRowIndexForByte,
  isByteCoveredByWindow,
  readLineAtOffset,
  readLogWindow,
  type LogWindow,
} from "./window";
import { StreamingSearchClient } from "./worker-client";

const OVERSCAN_ROWS = 10;
const DEFAULT_VIEWPORT_HEIGHT = 480;
const MAX_VIRTUAL_HEIGHT = 8_000_000;
const FILTER_LEVEL_BUTTONS: readonly LogLevel[] = ["fatal", "error", "warn", "info", "debug", "trace"];

export interface MountLargeLogOptions {
  readonly container: HTMLElement;
  readonly file: File;
  readonly locale: Locale;
  readonly mode: StreamFileMode;
  readonly headers: readonly string[];
  readonly initialWindow: LogWindow;
  readonly signal: AbortSignal;
}

function appendHighlightedText(target: HTMLElement, text: string, regex: RegExp | null): void {
  if (!regex) {
    target.textContent = text;
    return;
  }
  regex.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let count = 0;
  while ((match = regex.exec(text)) !== null && count < 64) {
    if (match[0].length === 0) {
      regex.lastIndex += 1;
      continue;
    }
    if (match.index > lastIndex) {
      target.append(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const mark = document.createElement("mark");
    mark.textContent = match[0];
    target.append(mark);
    lastIndex = match.index + match[0].length;
    count += 1;
  }
  if (lastIndex < text.length) {
    target.append(document.createTextNode(text.slice(lastIndex)));
  }
}

export function mountLargeLogUi(options: MountLargeLogOptions): ViewerController {
  const { container, file, locale, mode, headers, signal } = options;
  const copy = selectMessages(locale, {
    "zh-CN": {
      searchPlaceholder: "流式搜索（支持正则）…",
      searchBtn: "搜索",
      stopBtn: "停止",
      clearBtn: "清除",
      regexTitle: "正则表达式",
      caseTitle: "区分大小写",
      top: "顶部",
      end: "末尾",
      encoding: "编码",
      columnsPrefix: "列头：",
      viewportLabel: "流式日志内容",
      emptyFile: "空文件（0 字节）",
      noMatches: "没有匹配的行。",
      scanning: (pct: number, matches: number, lines: number) =>
        `正在流式扫描 ${pct}% · 已扫描 ${lines.toLocaleString()} 行 · 匹配 ${matches.toLocaleString()} 条`,
      scanDone: (matches: number, lines: number, truncated: boolean) =>
        truncated
          ? `已扫描 ${lines.toLocaleString()} 行 · 匹配达到上限（前 ${matches.toLocaleString()} 条）`
          : `已扫描 ${lines.toLocaleString()} 行 · 共匹配 ${matches.toLocaleString()} 条`,
      invalidRegex: (msg: string) => `正则表达式无效：${msg}`,
      readError: "读取文件分片失败。",
      statusWindow: (offset: string, total: string, pct: number) =>
        `偏移 ${offset} / ${total} (${pct}%)`,
      statusFiltered: (shown: number, total: number) =>
        `筛选结果 · 共 ${total.toLocaleString()} 条匹配（当前窗口 ${shown} 行）`,
      lineDetails: "行详情",
      lineNum: (n: number) => `第 ${n.toLocaleString()} 行`,
      byteOffset: (offset: string) => `偏移 ${offset}`,
      jumpContext: "定位到原文件",
      close: "关闭",
      truncatedNote: "该行超过 64 KiB，详情仅显示前 64 KiB。",
      field: "字段",
      value: "值",
    },
    en: {
      searchPlaceholder: "Stream search (supports regex)…",
      searchBtn: "Search",
      stopBtn: "Stop",
      clearBtn: "Clear",
      regexTitle: "Regular expression",
      caseTitle: "Case sensitive",
      top: "Top",
      end: "End",
      encoding: "Encoding",
      columnsPrefix: "Columns: ",
      viewportLabel: "Streaming log lines",
      emptyFile: "Empty file (0 bytes)",
      noMatches: "No matching lines.",
      scanning: (pct: number, matches: number, lines: number) =>
        `Streaming scan ${pct}% · ${lines.toLocaleString()} lines · ${matches.toLocaleString()} matches`,
      scanDone: (matches: number, lines: number, truncated: boolean) =>
        truncated
          ? `Scanned ${lines.toLocaleString()} lines · match cap reached (first ${matches.toLocaleString()})`
          : `Scanned ${lines.toLocaleString()} lines · ${matches.toLocaleString()} matches`,
      invalidRegex: (msg: string) => `Invalid regex: ${msg}`,
      readError: "Unable to read this file slice.",
      statusWindow: (offset: string, total: string, pct: number) =>
        `Offset ${offset} / ${total} (${pct}%)`,
      statusFiltered: (shown: number, total: number) =>
        `Filtered view · ${total.toLocaleString()} matches (${shown} rows visible)`,
      lineDetails: "Line details",
      lineNum: (n: number) => `Line ${n.toLocaleString()}`,
      byteOffset: (offset: string) => `Offset ${offset}`,
      jumpContext: "Jump to context",
      close: "Close",
      truncatedNote: "Line exceeds 64 KiB; showing first 64 KiB.",
      field: "Field",
      value: "Value",
    },
  });

  let disposed = false;
  let currentWindow = options.initialWindow;
  let encoding = "utf-8";
  let decoder = createTextDecoder(encoding);
  let isRegex = false;
  let caseSensitive = false;
  const activeLevels = new Set<LogLevel>();

  // Filter / search state
  let filterActive = false;
  let isScanning = false;
  let highlightRegex: RegExp | null = null;
  let matches: MatchedLineEntry[] = [];
  let selectedByteOffset: number | null = null;
  let loadSeq = 0;
  let filterRenderSeq = 0;
  let rafId = 0;

  const searchClient = new StreamingSearchClient();
  const offsetDigits = Math.max(6, Math.ceil(Math.log2(Math.max(file.size, 1)) / 4));
  const totalSizeLabel = formatByteSize(file.size);

  const root = document.createElement("div");
  root.className = "anyfile-log";
  root.style.setProperty("--anyfile-log-gutter", `${offsetDigits + 4}ch`);
  installLargeLogStyles(root);

  // Toolbar
  const toolbar = document.createElement("div");
  toolbar.className = "anyfile-log__bar";

  const badge = document.createElement("span");
  badge.className = "anyfile-log__badge";
  badge.textContent = `${mode.toUpperCase()} · ${totalSizeLabel}`;

  const searchWrap = document.createElement("div");
  searchWrap.className = "anyfile-log__search";

  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.className = "anyfile-log__input";
  searchInput.placeholder = copy.searchPlaceholder;
  searchInput.setAttribute("aria-label", copy.searchPlaceholder);

  const regexBtn = document.createElement("button");
  regexBtn.type = "button";
  regexBtn.className = "anyfile-log__btn";
  regexBtn.textContent = ".*";
  regexBtn.title = copy.regexTitle;
  regexBtn.setAttribute("aria-pressed", "false");

  const caseBtn = document.createElement("button");
  caseBtn.type = "button";
  caseBtn.className = "anyfile-log__btn";
  caseBtn.textContent = "Aa";
  caseBtn.title = copy.caseTitle;
  caseBtn.setAttribute("aria-pressed", "false");

  const searchBtn = document.createElement("button");
  searchBtn.type = "button";
  searchBtn.className = "anyfile-log__btn";
  searchBtn.textContent = copy.searchBtn;

  const stopBtn = document.createElement("button");
  stopBtn.type = "button";
  stopBtn.className = "anyfile-log__btn";
  stopBtn.textContent = copy.stopBtn;
  stopBtn.hidden = true;

  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "anyfile-log__btn";
  clearBtn.textContent = copy.clearBtn;
  clearBtn.hidden = true;

  searchWrap.append(searchInput, regexBtn, caseBtn, searchBtn, stopBtn, clearBtn);

  // Level pills
  const levelsWrap = document.createElement("div");
  levelsWrap.className = "anyfile-log__levels";
  const levelButtons = new Map<LogLevel, HTMLButtonElement>();
  for (const level of FILTER_LEVEL_BUTTONS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `anyfile-log__pill anyfile-log__pill--${level}`;
    btn.textContent = level.toUpperCase();
    btn.setAttribute("aria-pressed", "false");
    levelButtons.set(level, btn);
    levelsWrap.append(btn);
  }

  // Navigation & encoding controls
  const topBtn = document.createElement("button");
  topBtn.type = "button";
  topBtn.className = "anyfile-log__btn";
  topBtn.textContent = copy.top;

  const endBtn = document.createElement("button");
  endBtn.type = "button";
  endBtn.className = "anyfile-log__btn";
  endBtn.textContent = copy.end;

  const encodingSelect = document.createElement("select");
  encodingSelect.className = "anyfile-log__select";
  encodingSelect.setAttribute("aria-label", copy.encoding);
  for (const opt of ENCODING_OPTIONS) {
    const optionEl = document.createElement("option");
    optionEl.value = opt.value;
    optionEl.textContent = opt.label;
    encodingSelect.append(optionEl);
  }

  toolbar.append(badge, searchWrap, levelsWrap, topBtn, endBtn, encodingSelect);

  // Optional CSV/TSV column header strip
  let headerStrip: HTMLDivElement | null = null;
  if (headers.length > 0) {
    headerStrip = document.createElement("div");
    headerStrip.className = "anyfile-log__header";
    headerStrip.textContent = `${copy.columnsPrefix}${headers.join(" | ")}`;
  }

  // Banner for search progress / regex errors
  const banner = document.createElement("div");
  banner.className = "anyfile-log__banner";
  banner.hidden = true;

  // Main viewport + virtual surface
  const main = document.createElement("div");
  main.className = "anyfile-log__main";

  const viewport = document.createElement("div");
  viewport.className = "anyfile-log__viewport";
  viewport.tabIndex = 0;
  viewport.setAttribute("role", "region");
  viewport.setAttribute("aria-label", copy.viewportLabel);

  const surface = document.createElement("div");
  surface.className = "anyfile-log__surface";

  const rowsHost = document.createElement("div");
  rowsHost.className = "anyfile-log__rows";

  surface.append(rowsHost);
  viewport.append(surface);

  const inspector = createLineInspector(
    mode,
    headers,
    {
      lineDetails: copy.lineDetails,
      lineNum: copy.lineNum,
      byteOffset: copy.byteOffset,
      jumpContext: copy.jumpContext,
      close: copy.close,
      truncatedNote: copy.truncatedNote,
      field: copy.field,
      value: copy.value,
    },
    (targetOffset) => {
      clearFilter();
      void jumpToByte(targetOffset, false);
    },
  );

  main.append(viewport, inspector.element);

  // Status bar
  const statusBar = document.createElement("div");
  statusBar.className = "anyfile-log__status";
  const statusLeft = document.createElement("span");
  const statusRight = document.createElement("span");
  statusBar.append(statusLeft, statusRight);

  root.append(toolbar);
  if (headerStrip) root.append(headerStrip);
  root.append(banner, main, statusBar);
  container.replaceChildren(root);

  const updateLevelCounts = (counts?: LevelCounts) => {
    for (const [level, btn] of levelButtons) {
      const count = counts ? counts[level] : 0;
      btn.textContent = counts && count > 0 ? `${level.toUpperCase()} (${count.toLocaleString()})` : level.toUpperCase();
    }
  };

  const setBanner = (text: string | null, isError = false) => {
    if (!text) {
      banner.hidden = true;
      banner.textContent = "";
      banner.classList.remove("anyfile-log__banner--error");
      return;
    }
    banner.hidden = false;
    banner.textContent = text;
    banner.classList.toggle("anyfile-log__banner--error", isError);
  };

  const virtualHeightForRaw = (): number => {
    if (file.size === 0) return ROW_HEIGHT;
    const estRows = Math.max(currentWindow.rows.length, Math.ceil(file.size / currentWindow.avgBytesPerRow));
    return Math.min(MAX_VIRTUAL_HEIGHT, Math.max(ROW_HEIGHT, estRows * ROW_HEIGHT));
  };

  const byteForScrollTop = (scrollTop: number): { byte: number; alignEnd: boolean } => {
    const totalHeight = virtualHeightForRaw();
    const viewH = viewport.clientHeight || DEFAULT_VIEWPORT_HEIGHT;
    const maxScroll = Math.max(1, totalHeight - viewH);
    const ratio = Math.max(0, Math.min(1, scrollTop / maxScroll));
    if (ratio >= 0.999) return { byte: file.size, alignEnd: true };
    return { byte: Math.floor(ratio * file.size), alignEnd: false };
  };

  const scrollTopForByte = (byteOffset: number): number => {
    const totalHeight = virtualHeightForRaw();
    const viewH = viewport.clientHeight || DEFAULT_VIEWPORT_HEIGHT;
    const maxScroll = Math.max(0, totalHeight - viewH);
    if (file.size <= 0) return 0;
    return Math.round((Math.max(0, Math.min(byteOffset, file.size)) / file.size) * maxScroll);
  };

  const inspectRow = async (
    byteOffset: number,
    byteLength: number,
    lineNumber: number | undefined,
    level: LogLevel,
    canJumpContext: boolean,
  ) => {
    selectedByteOffset = byteOffset;
    try {
      const full = await readLineAtOffset(file, byteOffset, byteLength, decoder, signal);
      if (disposed || signal.aborted) return;
      inspector.show({
        lineNumber,
        byteOffset,
        byteLength,
        level,
        text: full.text,
        truncated: full.truncated,
        canJumpContext,
      });
    } catch (error) {
      if (!isViewerAbortError(error) && !disposed) {
        setBanner(copy.readError, true);
      }
    }
  };

  const createRowElement = (
    gutterText: string,
    text: string,
    level: LogLevel,
    byteOffset: number,
    byteLength: number,
    lineNumber: number | undefined,
    canJumpContext: boolean,
  ): HTMLDivElement => {
    const rowEl = document.createElement("div");
    rowEl.className = "anyfile-log__row";
    if (level !== "unknown") rowEl.classList.add(`anyfile-log__row--${level}`);
    if (selectedByteOffset === byteOffset) rowEl.classList.add("anyfile-log__row--selected");

    const gutter = document.createElement("span");
    gutter.className = "anyfile-log__gutter";
    gutter.textContent = gutterText;

    const lvl = document.createElement("span");
    lvl.className = `anyfile-log__lvl${level !== "unknown" ? ` anyfile-log__lvl--${level}` : ""}`;
    lvl.textContent = level === "unknown" ? "" : level.slice(0, 4).toUpperCase();

    const textEl = document.createElement("span");
    textEl.className = "anyfile-log__text";
    appendHighlightedText(textEl, text, filterActive ? highlightRegex : null);

    rowEl.append(gutter, lvl, textEl);
    rowEl.addEventListener("click", () => {
      void inspectRow(byteOffset, byteLength, lineNumber, level, canJumpContext);
    });
    return rowEl;
  };

  const renderRawView = () => {
    if (disposed) return;
    if (file.size === 0) {
      surface.style.height = `${ROW_HEIGHT * 2}px`;
      rowsHost.style.transform = "translateY(0px)";
      rowsHost.replaceChildren();
      const empty = document.createElement("div");
      empty.className = "anyfile-log__empty";
      empty.textContent = copy.emptyFile;
      rowsHost.append(empty);
      statusLeft.textContent = copy.emptyFile;
      statusRight.textContent = totalSizeLabel;
      return;
    }

    const totalHeight = virtualHeightForRaw();
    surface.style.height = `${totalHeight}px`;

    const scrollTop = viewport.scrollTop;
    const viewH = viewport.clientHeight || DEFAULT_VIEWPORT_HEIGHT;
    const { byte: anchorByte, alignEnd } = byteForScrollTop(scrollTop);

    if (!isByteCoveredByWindow(currentWindow, anchorByte, alignEnd)) {
      const seq = ++loadSeq;
      void readLogWindow(file, anchorByte, alignEnd, signal)
        .then((win) => {
          if (disposed || signal.aborted || seq !== loadSeq || filterActive) return;
          currentWindow = win;
          renderRawView();
        })
        .catch((error: unknown) => {
          if (!isViewerAbortError(error) && !disposed) {
            setBanner(copy.readError, true);
          }
        });
    }

    const visibleCount = Math.ceil(viewH / ROW_HEIGHT) + OVERSCAN_ROWS * 2;
    const anchorRowIdx = alignEnd
      ? Math.max(0, currentWindow.rows.length - visibleCount)
      : findRowIndexForByte(currentWindow.rows, anchorByte);
    const startIdx = Math.max(0, anchorRowIdx - OVERSCAN_ROWS);
    const endIdx = Math.min(currentWindow.rows.length, startIdx + visibleCount);

    const frag = document.createDocumentFragment();
    for (let i = startIdx; i < endIdx; i += 1) {
      const row = currentWindow.rows[i];
      const text = decodeWindowRow(currentWindow, row, decoder);
      const level = detectLogLevel(text);
      const gutter = row.lineNumber !== undefined
        ? String(row.lineNumber)
        : `0x${row.byteOffset.toString(16).padStart(offsetDigits, "0").toUpperCase()}`;
      frag.append(createRowElement(gutter, text, level, row.byteOffset, row.byteLength, row.lineNumber, false));
    }

    rowsHost.style.transform = `translateY(${Math.max(0, scrollTop - OVERSCAN_ROWS * ROW_HEIGHT)}px)`;
    rowsHost.replaceChildren(frag);

    const firstRow = currentWindow.rows[startIdx];
    const displayByte = firstRow ? firstRow.byteOffset : anchorByte;
    const pct = file.size > 0 ? Math.min(100, Math.round((displayByte / file.size) * 100)) : 0;
    statusLeft.textContent = copy.statusWindow(formatByteSize(displayByte), totalSizeLabel, pct);
    statusRight.textContent = `${mode.toUpperCase()} · ${encoding.toUpperCase()}`;
  };

  const renderFilteredView = async () => {
    if (disposed || !filterActive) return;
    const seq = ++filterRenderSeq;

    if (matches.length === 0) {
      surface.style.height = `${ROW_HEIGHT * 2}px`;
      rowsHost.style.transform = "translateY(0px)";
      rowsHost.replaceChildren();
      if (!isScanning) {
        const empty = document.createElement("div");
        empty.className = "anyfile-log__empty";
        empty.textContent = copy.noMatches;
        rowsHost.append(empty);
      }
      statusLeft.textContent = copy.statusFiltered(0, 0);
      return;
    }

    const totalHeight = Math.min(MAX_VIRTUAL_HEIGHT, matches.length * ROW_HEIGHT);
    surface.style.height = `${totalHeight}px`;

    const viewH = viewport.clientHeight || DEFAULT_VIEWPORT_HEIGHT;
    const scrollTop = viewport.scrollTop;
    const maxScroll = Math.max(1, totalHeight - viewH);
    const visibleCount = Math.ceil(viewH / ROW_HEIGHT) + OVERSCAN_ROWS * 2;
    const maxStartIdx = Math.max(0, matches.length - visibleCount);
    const startIdx = matches.length * ROW_HEIGHT <= MAX_VIRTUAL_HEIGHT
      ? Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN_ROWS)
      : Math.round((scrollTop / maxScroll) * maxStartIdx);
    const endIdx = Math.min(matches.length, startIdx + visibleCount);

    const sliceEntries = matches.slice(startIdx, endIdx);
    const texts = await Promise.all(
      sliceEntries.map((entry) =>
        readLineAtOffset(file, entry.byteOffset, Math.min(entry.byteLength, 4096), decoder, signal)
          .then((res) => res.text)
          .catch(() => ""),
      ),
    );
    if (disposed || signal.aborted || seq !== filterRenderSeq || !filterActive) return;

    const frag = document.createDocumentFragment();
    for (let i = 0; i < sliceEntries.length; i += 1) {
      const entry = sliceEntries[i];
      frag.append(
        createRowElement(
          String(entry.lineNumber),
          texts[i],
          entry.level,
          entry.byteOffset,
          entry.byteLength,
          entry.lineNumber,
          true,
        ),
      );
    }

    const topPx = matches.length * ROW_HEIGHT <= MAX_VIRTUAL_HEIGHT
      ? startIdx * ROW_HEIGHT
      : Math.max(0, scrollTop - OVERSCAN_ROWS * ROW_HEIGHT);
    rowsHost.style.transform = `translateY(${topPx}px)`;
    rowsHost.replaceChildren(frag);
    statusLeft.textContent = copy.statusFiltered(sliceEntries.length, matches.length);
  };

  const scheduleRender = () => {
    if (disposed || rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      if (filterActive) void renderFilteredView();
      else renderRawView();
    });
  };

  const jumpToByte = async (targetByte: number, alignEnd: boolean) => {
    const seq = ++loadSeq;
    try {
      const win = await readLogWindow(file, targetByte, alignEnd, signal);
      if (disposed || signal.aborted || seq !== loadSeq) return;
      currentWindow = win;
      viewport.scrollTop = alignEnd ? virtualHeightForRaw() : scrollTopForByte(targetByte);
      renderRawView();
    } catch (error) {
      if (!isViewerAbortError(error) && !disposed) {
        setBanner(copy.readError, true);
      }
    }
  };

  const clearFilter = () => {
    searchClient.cancel();
    filterActive = false;
    isScanning = false;
    highlightRegex = null;
    matches = [];
    activeLevels.clear();
    searchInput.value = "";
    for (const btn of levelButtons.values()) btn.setAttribute("aria-pressed", "false");
    updateLevelCounts(undefined);
    stopBtn.hidden = true;
    clearBtn.hidden = true;
    setBanner(null);
    renderRawView();
  };

  const startSearch = () => {
    const query = searchInput.value;
    const levels = [...activeLevels];
    if (query.length === 0 && levels.length === 0) {
      clearFilter();
      return;
    }

    try {
      const compiled = compileSearchMatcher(query, isRegex, caseSensitive);
      highlightRegex = compiled.highlightRegex;
    } catch (error) {
      setBanner(copy.invalidRegex(error instanceof Error ? error.message : String(error)), true);
      return;
    }

    filterActive = true;
    isScanning = true;
    matches = [];
    viewport.scrollTop = 0;
    stopBtn.hidden = false;
    clearBtn.hidden = false;
    setBanner(copy.scanning(0, 0, 0));

    searchClient.start(
      file,
      { query, isRegex, caseSensitive, levels, encoding },
      {
        onProgress(update) {
          if (disposed) return;
          if (update.batch.length > 0) {
            for (const entry of update.batch) matches.push(entry);
          }
          updateLevelCounts(update.levelCounts);
          const pct = update.totalBytes > 0
            ? Math.min(100, Math.round((update.scannedBytes / update.totalBytes) * 100))
            : 100;
          if (update.done) {
            isScanning = false;
            stopBtn.hidden = true;
            setBanner(copy.scanDone(update.totalMatches, update.scannedLines, update.truncated));
          } else {
            setBanner(copy.scanning(pct, update.totalMatches, update.scannedLines));
          }
          scheduleRender();
        },
        onError(message) {
          if (disposed) return;
          isScanning = false;
          stopBtn.hidden = true;
          setBanner(message, true);
        },
      },
    );
    void renderFilteredView();
  };

  // Event listeners
  const onScroll = () => scheduleRender();
  viewport.addEventListener("scroll", onScroll, { passive: true });

  searchBtn.addEventListener("click", startSearch);
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") startSearch();
  });
  stopBtn.addEventListener("click", () => {
    searchClient.cancel();
    isScanning = false;
    stopBtn.hidden = true;
  });
  clearBtn.addEventListener("click", clearFilter);

  regexBtn.addEventListener("click", () => {
    isRegex = !isRegex;
    regexBtn.setAttribute("aria-pressed", String(isRegex));
    if (filterActive) startSearch();
  });

  caseBtn.addEventListener("click", () => {
    caseSensitive = !caseSensitive;
    caseBtn.setAttribute("aria-pressed", String(caseSensitive));
    if (filterActive) startSearch();
  });

  for (const [level, btn] of levelButtons) {
    btn.addEventListener("click", () => {
      if (activeLevels.has(level)) activeLevels.delete(level);
      else activeLevels.add(level);
      btn.setAttribute("aria-pressed", String(activeLevels.has(level)));
      startSearch();
    });
  }

  topBtn.addEventListener("click", () => {
    if (filterActive) {
      viewport.scrollTop = 0;
      scheduleRender();
    } else {
      void jumpToByte(0, false);
    }
  });

  endBtn.addEventListener("click", () => {
    if (filterActive) {
      viewport.scrollTop = surface.scrollHeight;
      scheduleRender();
    } else {
      void jumpToByte(file.size, true);
    }
  });

  encodingSelect.addEventListener("change", () => {
    encoding = encodingSelect.value;
    decoder = createTextDecoder(encoding);
    if (filterActive) startSearch();
    else renderRawView();
  });

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
    searchClient.dispose();
    viewport.removeEventListener("scroll", onScroll);
    signal.removeEventListener("abort", dispose);
    root.remove();
  };

  signal.addEventListener("abort", dispose, { once: true });
  renderRawView();

  return { dispose };
}

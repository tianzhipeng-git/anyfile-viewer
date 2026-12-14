import {
  isViewerAbortError,
  type Locale,
  type ViewerController,
} from "@anyfile/viewer-protocol";

import {
  createTextDecoder,
  detectLogLevel,
  formatByteSize,
  type LogLevel,
  type StreamFileMode,
} from "./format";
import { createLineInspector } from "./inspector";
import { compileSearchMatcher, type MatchedLineEntry } from "./search-engine";
import { ROW_HEIGHT, installLargeLogStyles } from "./styles";
import { createLargeLogToolbar, selectLargeLogCopy } from "./toolbar";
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
  const copy = selectLargeLogCopy(locale);

  let disposed = false;
  let currentWindow = options.initialWindow;
  let encoding = "utf-8";
  let decoder = createTextDecoder(encoding);
  let isRegex = false;
  let caseSensitive = false;
  const activeLevels = new Set<LogLevel>();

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

  const tb = createLargeLogToolbar(mode, totalSizeLabel, copy);

  let headerStrip: HTMLDivElement | null = null;
  if (headers.length > 0) {
    headerStrip = document.createElement("div");
    headerStrip.className = "anyfile-log__header";
    headerStrip.textContent = `${copy.columnsPrefix}${headers.join(" | ")}`;
  }

  const banner = document.createElement("div");
  banner.className = "anyfile-log__banner";
  banner.hidden = true;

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

  const inspector = createLineInspector(mode, headers, copy, (targetOffset) => {
    clearFilter();
    void jumpToByte(targetOffset, false);
  });

  main.append(viewport, inspector.element);

  const statusBar = document.createElement("div");
  statusBar.className = "anyfile-log__status";
  const statusLeft = document.createElement("span");
  const statusRight = document.createElement("span");
  statusBar.append(statusLeft, statusRight);

  root.append(tb.element);
  if (headerStrip) root.append(headerStrip);
  root.append(banner, main, statusBar);
  container.replaceChildren(root);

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
    const maxScroll = Math.max(1, totalHeight - viewH);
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
      if (!isViewerAbortError(error) && !disposed) setBanner(copy.readError, true);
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
          if (!isViewerAbortError(error) && !disposed) setBanner(copy.readError, true);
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
      if (!isViewerAbortError(error) && !disposed) setBanner(copy.readError, true);
    }
  };

  const clearFilter = () => {
    searchClient.cancel();
    filterActive = false;
    isScanning = false;
    highlightRegex = null;
    matches = [];
    activeLevels.clear();
    tb.searchInput.value = "";
    for (const btn of tb.levelButtons.values()) btn.setAttribute("aria-pressed", "false");
    tb.updateLevelCounts(undefined);
    tb.stopBtn.hidden = true;
    tb.clearBtn.hidden = true;
    setBanner(null);
    renderRawView();
  };

  const startSearch = () => {
    const query = tb.searchInput.value;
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
    tb.stopBtn.hidden = false;
    tb.clearBtn.hidden = false;
    setBanner(copy.scanning(0, 0, 0));

    searchClient.start(
      file,
      { query, isRegex, caseSensitive, levels, encoding },
      {
        onProgress(update) {
          if (disposed) return;
          for (const entry of update.batch) matches.push(entry);
          tb.updateLevelCounts(update.levelCounts);
          const pct = update.totalBytes > 0
            ? Math.min(100, Math.round((update.scannedBytes / update.totalBytes) * 100))
            : 100;
          if (update.done) {
            isScanning = false;
            tb.stopBtn.hidden = true;
            setBanner(copy.scanDone(update.totalMatches, update.scannedLines, update.truncated));
          } else {
            setBanner(copy.scanning(pct, update.totalMatches, update.scannedLines));
          }
          scheduleRender();
        },
        onError(message) {
          if (disposed) return;
          isScanning = false;
          tb.stopBtn.hidden = true;
          setBanner(message, true);
        },
      },
    );
    void renderFilteredView();
  };

  const onScroll = () => scheduleRender();
  viewport.addEventListener("scroll", onScroll, { passive: true });
  tb.searchBtn.addEventListener("click", startSearch);
  tb.searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") startSearch();
  });
  tb.stopBtn.addEventListener("click", () => {
    searchClient.cancel();
    isScanning = false;
    tb.stopBtn.hidden = true;
  });
  tb.clearBtn.addEventListener("click", clearFilter);
  tb.regexBtn.addEventListener("click", () => {
    isRegex = !isRegex;
    tb.regexBtn.setAttribute("aria-pressed", String(isRegex));
    if (filterActive) startSearch();
  });
  tb.caseBtn.addEventListener("click", () => {
    caseSensitive = !caseSensitive;
    tb.caseBtn.setAttribute("aria-pressed", String(caseSensitive));
    if (filterActive) startSearch();
  });
  for (const [level, btn] of tb.levelButtons) {
    btn.addEventListener("click", () => {
      if (activeLevels.has(level)) activeLevels.delete(level);
      else activeLevels.add(level);
      btn.setAttribute("aria-pressed", String(activeLevels.has(level)));
      startSearch();
    });
  }
  tb.topBtn.addEventListener("click", () => {
    if (filterActive) {
      viewport.scrollTop = 0;
      scheduleRender();
    } else {
      void jumpToByte(0, false);
    }
  });
  tb.endBtn.addEventListener("click", () => {
    if (filterActive) {
      viewport.scrollTop = surface.scrollHeight;
      scheduleRender();
    } else {
      void jumpToByte(file.size, true);
    }
  });
  tb.encodingSelect.addEventListener("change", () => {
    encoding = tb.encodingSelect.value;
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

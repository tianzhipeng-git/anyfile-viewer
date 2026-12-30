import {
  ViewerError,
  abortError,
  readBlob,
  selectMessages,
  type OpenViewerContext,
  type ViewerController,
} from "@anyfile/viewer-protocol";

import { ENCODING_OPTIONS, createDecoder } from "./encodings";
import {
  computeWindowRange,
  decodeWindowRow,
  findRowIndexForByte,
  isByteCoveredByWindow,
  nextByteAfterRow,
  parseTextWindow,
  type TextWindow,
  type TextWindowRow,
} from "./text-window";

const ROW_HEIGHT = 20;
const OVERSCAN_ROWS = 8;
const DEFAULT_VIEWPORT_HEIGHT = 480;
const MAX_VIRTUAL_HEIGHT = 8_000_000;

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function formatGutter(row: TextWindowRow, offsetDigits: number): string {
  if (row.isContinuation) return "↪";
  if (row.lineNumber !== undefined) return String(row.lineNumber);
  return `0x${row.byteOffset.toString(16).padStart(offsetDigits, "0").toUpperCase()}`;
}

function installLargeTextStyles(root: HTMLElement): void {
  const style = document.createElement("style");
  style.textContent = `
    .anyfile-code-large { box-sizing:border-box; display:flex; flex-direction:column; height:100%; min-height:0; width:100%; overflow:hidden; background:var(--viewer-background,#fff); color:var(--viewer-foreground,#111); font-family:var(--viewer-font-family,system-ui,-apple-system,sans-serif); }
    .anyfile-code-large__toolbar { flex:none; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px 12px; padding:6px 12px; border-bottom:1px solid var(--viewer-border,#ddd); background:var(--viewer-surface,color-mix(in srgb,var(--viewer-background,#fff) 94%,var(--viewer-foreground,#111))); font-size:12px; line-height:1.4; }
    .anyfile-code-large__meta { display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px; min-width:0; }
    .anyfile-code-large__badge { display:inline-flex; align-items:center; padding:2px 8px; border-radius:999px; border:1px solid color-mix(in srgb,var(--viewer-accent,#2563eb) 30%,var(--viewer-border,#ddd)); background:color-mix(in srgb,var(--viewer-accent,#2563eb) 10%,transparent); color:var(--viewer-foreground,#111); font-weight:500; white-space:nowrap; }
    .anyfile-code-large__status { color:color-mix(in srgb,var(--viewer-foreground,#111) 70%,transparent); font-variant-numeric:tabular-nums; }
    .anyfile-code-large__actions { display:flex; align-items:center; gap:4px; flex:none; }
    .anyfile-code-large__btn { appearance:none; border:1px solid var(--viewer-border,#ddd); border-radius:6px; background:var(--viewer-background,#fff); color:var(--viewer-foreground,#111); padding:3px 8px; font:inherit; cursor:pointer; white-space:nowrap; }
    .anyfile-code-large__btn:hover:not(:disabled) { background:color-mix(in srgb,var(--viewer-accent,#2563eb) 10%,var(--viewer-background,#fff)); border-color:color-mix(in srgb,var(--viewer-accent,#2563eb) 40%,var(--viewer-border,#ddd)); }
    .anyfile-code-large__btn:focus-visible { outline:2px solid var(--viewer-accent,#2563eb); outline-offset:1px; }
    .anyfile-code-large__btn:disabled { opacity:0.45; cursor:default; }
    .anyfile-code-large__encoding { display:inline-flex; align-items:center; gap:6px; }
    .anyfile-code-large__encoding select { appearance:auto; border:1px solid var(--viewer-border,#ddd); border-radius:6px; background:var(--viewer-background,#fff); color:var(--viewer-foreground,#111); padding:3px 6px; font:inherit; cursor:pointer; }
    .anyfile-code-large__viewport { flex:1; min-height:0; min-width:0; overflow:auto; font-family:var(--viewer-font-mono,ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Liberation Mono","Courier New",monospace); font-size:13px; line-height:${ROW_HEIGHT}px; }
    .anyfile-code-large__viewport:focus-visible { outline:2px solid var(--viewer-accent,#2563eb); outline-offset:-2px; }
    .anyfile-code-large__surface { position:relative; min-width:max-content; width:100%; }
    .anyfile-code-large__rows { position:absolute; inset-inline:0; top:0; }
    .anyfile-code-large__row { box-sizing:border-box; display:flex; align-items:center; height:${ROW_HEIGHT}px; min-width:max-content; width:100%; }
    .anyfile-code-large__row:hover { background:color-mix(in srgb,var(--viewer-accent,#2563eb) 6%,transparent); }
    .anyfile-code-large__gutter { flex:none; box-sizing:border-box; width:var(--anyfile-code-gutter-width,10ch); padding:0 12px 0 10px; text-align:right; color:color-mix(in srgb,var(--viewer-foreground,#111) 48%,transparent); background:color-mix(in srgb,var(--viewer-background,#fff) 94%,var(--viewer-foreground,#111)); border-right:1px solid var(--viewer-border,#ddd); user-select:none; white-space:pre; }
    .anyfile-code-large__text { flex:1; padding:0 16px 0 12px; white-space:pre; tab-size:4; }
    .anyfile-code-large__error { position:sticky; left:0; padding:24px; color:var(--viewer-danger,#b42318); font-family:var(--viewer-font-family,system-ui,-apple-system,sans-serif); }
  `;
  root.append(style);
}

export async function openLargeText(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, locale, reportProgress, reportPreview, signal } = context;
  const copy = selectMessages(locale, {
    "zh-CN": {
      reading: "正在读取大文件首屏窗口…",
      ready: "大文件虚拟窗口预览已打开",
      failed: "无法打开代码或文本文件。",
      readFailed: "无法读取当前文件窗口。",
      badge: (size: string) => `大文件虚拟窗口预览 · ${size}`,
      viewportLabel: "大文件分块文本预览",
      top: "顶部",
      prev: "上一屏",
      next: "下一屏",
      end: "末尾",
      encodingLabel: "编码",
      statusLines: (startLine: number, endLine: number, offset: string, total: string, pct: number) =>
        `第 ${startLine}–${endLine} 行 · ${offset} / ${total} (${pct}%)`,
      statusOffset: (offset: string, total: string, pct: number) =>
        `偏移 ${offset} / ${total} (${pct}%)`,
    },
    en: {
      reading: "Reading initial text window…",
      ready: "Large text preview opened",
      failed: "Unable to open this code or text file.",
      readFailed: "Unable to read this window of the file.",
      badge: (size: string) => `Large file windowed preview · ${size}`,
      viewportLabel: "Large file chunked text preview",
      top: "Top",
      prev: "Prev",
      next: "Next",
      end: "End",
      encodingLabel: "Encoding",
      statusLines: (startLine: number, endLine: number, offset: string, total: string, pct: number) =>
        `Lines ${startLine}–${endLine} · ${offset} / ${total} (${pct}%)`,
      statusOffset: (offset: string, total: string, pct: number) =>
        `Offset ${offset} / ${total} (${pct}%)`,
    },
  });

  if (signal.aborted) throw abortError();

  const offsetDigits = Math.max(6, Math.ceil(Math.log2(Math.max(file.size, 1)) / 4));
  const totalSizeLabel = formatByteSize(file.size);
  let decoder = new TextDecoder();

  const root = document.createElement("div");
  root.className = "anyfile-code-large";
  root.style.setProperty("--anyfile-code-gutter-width", `${offsetDigits + 5}ch`);
  installLargeTextStyles(root);

  const toolbar = document.createElement("div");
  toolbar.className = "anyfile-code-large__toolbar";

  const meta = document.createElement("div");
  meta.className = "anyfile-code-large__meta";
  const badge = document.createElement("span");
  badge.className = "anyfile-code-large__badge";
  badge.textContent = copy.badge(totalSizeLabel);
  const status = document.createElement("span");
  status.className = "anyfile-code-large__status";
  status.setAttribute("role", "status");
  meta.append(badge, status);

  const actions = document.createElement("div");
  actions.className = "anyfile-code-large__actions";
  const makeButton = (label: string, action: string) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "anyfile-code-large__btn";
    btn.dataset.action = action;
    btn.textContent = label;
    return btn;
  };
  const topBtn = makeButton(copy.top, "top");
  const prevBtn = makeButton(copy.prev, "prev");
  const nextBtn = makeButton(copy.next, "next");
  const endBtn = makeButton(copy.end, "end");

  const encodingWrap = document.createElement("span");
  encodingWrap.className = "anyfile-code-large__encoding";
  const encodingLabel = document.createElement("label");
  encodingLabel.textContent = copy.encodingLabel;
  const encodingSelect = document.createElement("select");
  for (const option of ENCODING_OPTIONS) {
    const opt = document.createElement("option");
    opt.value = option.value;
    opt.textContent = option.label;
    encodingSelect.append(opt);
  }
  encodingLabel.append(encodingSelect);
  encodingWrap.append(encodingLabel);
  // Handle change after the first window is loaded so `cachedWindow` exists.
  encodingSelect.disabled = true;

  actions.append(encodingWrap, topBtn, prevBtn, nextBtn, endBtn);

  toolbar.append(meta, actions);

  const viewport = document.createElement("div");
  viewport.className = "anyfile-code-large__viewport";
  viewport.tabIndex = 0;
  viewport.setAttribute("aria-label", copy.viewportLabel);

  const surface = document.createElement("div");
  surface.className = "anyfile-code-large__surface";
  const rowsLayer = document.createElement("div");
  rowsLayer.className = "anyfile-code-large__rows";
  surface.append(rowsLayer);
  viewport.append(surface);
  root.append(toolbar, viewport);

  let disposed = false;
  let cachedWindow: TextWindow | undefined;
  let avgBytesPerRow = 80;
  let renderAbort: AbortController | undefined;
  let resizeObserver: ResizeObserver | undefined;
  let firstVisibleRowIdx = 0;
  let firstVisibleByte = 0;
  let nextPageByte = 0;
  let lastVisibleCount = 24;
  let lastProgrammaticScrollTop: number | undefined;
  let wheelDeltaRemainder = 0;

  const getVirtualMetrics = () => {
    const viewportHeight = Math.max(viewport.clientHeight || DEFAULT_VIEWPORT_HEIGHT, ROW_HEIGHT);
    const visibleRows = Math.max(1, Math.ceil(viewportHeight / ROW_HEIGHT));
    const estimatedRows = Math.max(1, Math.ceil(file.size / avgBytesPerRow));
    const rawVirtualHeight = estimatedRows * ROW_HEIGHT;
    const isHeightCapped = rawVirtualHeight > MAX_VIRTUAL_HEIGHT;
    const virtualHeight = Math.min(Math.max(rawVirtualHeight, viewportHeight), MAX_VIRTUAL_HEIGHT);
    const maxScrollTop = Math.max(virtualHeight - viewportHeight, 0);
    return { viewportHeight, visibleRows, virtualHeight, maxScrollTop, isHeightCapped };
  };

  const syncScrollTopForByte = (byteOffset: number, alignEnd: boolean) => {
    const { virtualHeight, maxScrollTop } = getVirtualMetrics();
    surface.style.height = `${virtualHeight}px`;
    const targetTop = alignEnd
      ? maxScrollTop
      : maxScrollTop === 0 || file.size === 0
        ? 0
        : Math.round((Math.max(0, Math.min(byteOffset, file.size)) / file.size) * maxScrollTop);
    lastProgrammaticScrollTop = targetTop;
    viewport.scrollTop = targetTop;
  };

  const loadWindow = async (
    anchorByte: number,
    alignEnd: boolean,
    abortSignal: AbortSignal,
  ): Promise<TextWindow> => {
    if (cachedWindow && isByteCoveredByWindow(cachedWindow, anchorByte, alignEnd)) {
      return cachedWindow;
    }
    const [start, end] = computeWindowRange(anchorByte, file.size, alignEnd);
    const bytes = await readBlob(file.slice(start, end), abortSignal);
    if (abortSignal.aborted) throw abortError();
    const parsed = parseTextWindow(bytes, start, file.size);
    cachedWindow = parsed;
    if (start === 0) {
      avgBytesPerRow = parsed.avgBytesPerRow;
    }
    return parsed;
  };

  const paintWindow = (win: TextWindow, anchorByte: number, alignEnd: boolean) => {
    const { visibleRows, virtualHeight } = getVirtualMetrics();
    surface.style.height = `${virtualHeight}px`;
    lastVisibleCount = visibleRows;

    const totalWinRows = win.rows.length;
    if (totalWinRows === 0) {
      rowsLayer.style.transform = `translateY(${viewport.scrollTop}px)`;
      rowsLayer.replaceChildren();
      status.textContent = copy.statusOffset(formatByteSize(0), totalSizeLabel, 0);
      return;
    }

    const firstVisibleIdx = alignEnd
      ? Math.max(0, totalWinRows - visibleRows)
      : findRowIndexForByte(win.rows, anchorByte);
    const maxLeadingOverscan = Math.min(OVERSCAN_ROWS, Math.floor(viewport.scrollTop / ROW_HEIGHT));
    const renderStart = Math.max(0, firstVisibleIdx - maxLeadingOverscan);
    const renderEnd = Math.min(totalWinRows, firstVisibleIdx + visibleRows + OVERSCAN_ROWS);
    const visibleEndIdx = Math.min(totalWinRows - 1, firstVisibleIdx + visibleRows - 1);

    const firstRow = win.rows[firstVisibleIdx];
    const lastRow = win.rows[visibleEndIdx];
    firstVisibleRowIdx = firstVisibleIdx;
    firstVisibleByte = firstRow.byteOffset;
    nextPageByte = nextByteAfterRow(win, visibleEndIdx);

    const layerTop = viewport.scrollTop - (firstVisibleIdx - renderStart) * ROW_HEIGHT;
    const fragment = document.createDocumentFragment();
    for (let i = renderStart; i < renderEnd; i += 1) {
      const row = win.rows[i];
      const rowEl = document.createElement("div");
      rowEl.className = "anyfile-code-large__row";
      rowEl.dataset.offset = String(row.byteOffset);
      if (row.lineNumber !== undefined) {
        rowEl.dataset.line = String(row.lineNumber);
      }

      const gutterEl = document.createElement("span");
      gutterEl.className = "anyfile-code-large__gutter";
      gutterEl.textContent = formatGutter(row, offsetDigits);

      const textEl = document.createElement("span");
      textEl.className = "anyfile-code-large__text";
      textEl.textContent = decodeWindowRow(win, row, decoder);

      rowEl.append(gutterEl, textEl);
      fragment.append(rowEl);
    }

    rowsLayer.style.transform = `translateY(${layerTop}px)`;
    rowsLayer.replaceChildren(fragment);

    const pct = file.size > 0
      ? Math.min(100, Math.round(((alignEnd ? file.size : firstRow.byteOffset) / file.size) * 100))
      : 0;
    const offsetLabel = formatByteSize(firstRow.byteOffset);
    if (firstRow.lineNumber !== undefined && lastRow.lineNumber !== undefined) {
      status.textContent = copy.statusLines(firstRow.lineNumber, lastRow.lineNumber, offsetLabel, totalSizeLabel, pct);
    } else {
      status.textContent = copy.statusOffset(offsetLabel, totalSizeLabel, pct);
    }

    const atStart = firstRow.byteOffset === 0;
    const atBottom = alignEnd || nextPageByte >= file.size;
    topBtn.disabled = atStart;
    prevBtn.disabled = atStart;
    nextBtn.disabled = atBottom;
    endBtn.disabled = atBottom;
  };

  const renderAt = async (anchorByte: number, alignEnd: boolean, throwOnError = false) => {
    if (disposed || signal.aborted) return;
    renderAbort?.abort();
    const currentAbort = new AbortController();
    renderAbort = currentAbort;

    try {
      const win = cachedWindow && isByteCoveredByWindow(cachedWindow, anchorByte, alignEnd)
        ? cachedWindow
        : await loadWindow(anchorByte, alignEnd, currentAbort.signal);
      if (disposed || currentAbort.signal.aborted || signal.aborted) return;
      paintWindow(win, anchorByte, alignEnd);
    } catch (error) {
      if (disposed || currentAbort.signal.aborted || signal.aborted) {
        if (throwOnError && signal.aborted) throw abortError();
        return;
      }
      if (throwOnError) throw error;
      const errEl = document.createElement("div");
      errEl.className = "anyfile-code-large__error";
      errEl.setAttribute("role", "alert");
      errEl.textContent = copy.readFailed;
      rowsLayer.style.transform = `translateY(${viewport.scrollTop}px)`;
      rowsLayer.replaceChildren(errEl);
    }
  };

  const renderFromScroll = () => {
    if (disposed || signal.aborted) return;
    const { maxScrollTop } = getVirtualMetrics();
    const scrollTop = viewport.scrollTop;
    const progress = maxScrollTop === 0 ? 0 : Math.min(Math.max(scrollTop / maxScrollTop, 0), 1);
    const alignEnd = maxScrollTop > 0 && scrollTop >= maxScrollTop - 1;
    const anchorByte = alignEnd ? file.size : Math.floor(progress * file.size);
    void renderAt(anchorByte, alignEnd);
  };

  const handleScroll = () => {
    if (
      lastProgrammaticScrollTop !== undefined
      && Math.abs(viewport.scrollTop - lastProgrammaticScrollTop) < 1
    ) {
      lastProgrammaticScrollTop = undefined;
      return;
    }
    lastProgrammaticScrollTop = undefined;
    wheelDeltaRemainder = 0;
    renderFromScroll();
  };

  const handleWheel = (event: WheelEvent) => {
    if (disposed || signal.aborted || event.ctrlKey) return;
    const { viewportHeight, visibleRows, isHeightCapped } = getVirtualMetrics();
    if (!isHeightCapped) return;

    const unitScale =
      event.deltaMode === 1 ? ROW_HEIGHT : event.deltaMode === 2 ? viewportHeight : 1;
    const deltaX = event.deltaX * unitScale;
    const deltaY = event.deltaY * unitScale;
    if (deltaY === 0 || Math.abs(deltaX) > Math.abs(deltaY)) return;

    event.preventDefault();

    wheelDeltaRemainder += deltaY;
    const rowDelta = Math.trunc(wheelDeltaRemainder / ROW_HEIGHT);
    if (rowDelta === 0) return;
    wheelDeltaRemainder -= rowDelta * ROW_HEIGHT;

    const win = cachedWindow;
    if (!win || win.rows.length === 0) return;

    if (rowDelta < 0 && firstVisibleByte === 0) {
      wheelDeltaRemainder = 0;
      return;
    }

    const atFileEnd = win.endByte >= file.size;
    const maxBottomIdx = Math.max(0, win.rows.length - visibleRows);
    if (rowDelta > 0 && atFileEnd && firstVisibleRowIdx >= maxBottomIdx) {
      wheelDeltaRemainder = 0;
      return;
    }

    const rawTargetIdx = firstVisibleRowIdx + rowDelta;
    let targetByte: number;
    let alignEnd = false;

    if (rawTargetIdx <= 0) {
      if (win.startByte === 0) {
        targetByte = 0;
        wheelDeltaRemainder = 0;
      } else {
        targetByte = Math.max(0, win.rows[0].byteOffset + rawTargetIdx * Math.round(win.avgBytesPerRow));
      }
    } else if (atFileEnd && rawTargetIdx >= maxBottomIdx) {
      targetByte = file.size;
      alignEnd = true;
      wheelDeltaRemainder = 0;
    } else if (rawTargetIdx < win.rows.length) {
      targetByte = win.rows[rawTargetIdx].byteOffset;
    } else {
      const afterWindowByte = nextByteAfterRow(win, win.rows.length - 1);
      const extraRows = rawTargetIdx - win.rows.length;
      targetByte = Math.min(file.size, afterWindowByte + extraRows * Math.round(win.avgBytesPerRow));
      alignEnd = targetByte >= file.size;
    }

    firstVisibleRowIdx = Math.max(0, Math.min(win.rows.length - 1, rawTargetIdx));
    firstVisibleByte = targetByte;
    syncScrollTopForByte(targetByte, alignEnd);
    void renderAt(targetByte, alignEnd);
  };

  const handleActionClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const button = target.closest<HTMLButtonElement>("button[data-action]");
    if (!button || button.disabled) return;
    const action = button.dataset.action;
    wheelDeltaRemainder = 0;

    if (action === "top") {
      syncScrollTopForByte(0, false);
      void renderAt(0, false);
    } else if (action === "end") {
      syncScrollTopForByte(file.size, true);
      void renderAt(file.size, true);
    } else if (action === "next") {
      const targetByte = Math.min(file.size, nextPageByte);
      const alignEnd = targetByte >= file.size;
      syncScrollTopForByte(targetByte, alignEnd);
      void renderAt(targetByte, alignEnd);
    } else if (action === "prev") {
      const stepBytes = Math.max(1024, Math.round(lastVisibleCount * avgBytesPerRow));
      const targetByte = Math.max(0, firstVisibleByte - stepBytes);
      syncScrollTopForByte(targetByte, false);
      void renderAt(targetByte, false);
    }
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    renderAbort?.abort();
    renderAbort = undefined;
    cachedWindow = undefined;
    viewport.removeEventListener("scroll", handleScroll);
    viewport.removeEventListener("wheel", handleWheel);
    actions.removeEventListener("click", handleActionClick);
    resizeObserver?.disconnect();
    resizeObserver = undefined;
    signal.removeEventListener("abort", dispose);
    root.remove();
  };

  try {
    signal.addEventListener("abort", dispose, { once: true });
    reportProgress({ stage: "reading", message: copy.reading, loaded: 0, total: file.size });
    container.replaceChildren(root);
    await renderAt(0, false, true);
    if (signal.aborted) throw abortError();

    viewport.addEventListener("scroll", handleScroll, { passive: true });
    viewport.addEventListener("wheel", handleWheel, { passive: false });
    actions.addEventListener("click", handleActionClick);
    encodingSelect.disabled = false;
    encodingSelect.addEventListener("change", () => {
      decoder = createDecoder(encodingSelect.value, cachedWindow?.bytes.subarray(0, 3)) ?? new TextDecoder();
      void renderAt(firstVisibleByte, false);
    });
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => renderFromScroll());
      resizeObserver.observe(viewport);
    }

    reportProgress({ stage: "ready", message: copy.ready });
    if (!disposed && !signal.aborted) reportPreview?.({ outcome: "success", kind: "static" });
    return { dispose };
  } catch (error) {
    dispose();
    if (error instanceof ViewerError || (error instanceof DOMException && error.name === "AbortError")) {
      throw error;
    }
    throw new ViewerError("open-failed", copy.failed, { cause: error });
  }
}

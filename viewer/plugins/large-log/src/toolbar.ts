import { selectMessages, type Locale } from "@anyfile/viewer-protocol";

import {
  ENCODING_OPTIONS,
  type LevelCounts,
  type LogLevel,
  type StreamFileMode,
} from "./format";

export const FILTER_LEVEL_BUTTONS: readonly LogLevel[] = [
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
];

export function selectLargeLogCopy(locale: Locale) {
  return selectMessages(locale, {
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
}

export type LargeLogCopy = ReturnType<typeof selectLargeLogCopy>;

export interface LargeLogToolbar {
  readonly element: HTMLDivElement;
  readonly searchInput: HTMLInputElement;
  readonly regexBtn: HTMLButtonElement;
  readonly caseBtn: HTMLButtonElement;
  readonly searchBtn: HTMLButtonElement;
  readonly stopBtn: HTMLButtonElement;
  readonly clearBtn: HTMLButtonElement;
  readonly topBtn: HTMLButtonElement;
  readonly endBtn: HTMLButtonElement;
  readonly encodingSelect: HTMLSelectElement;
  readonly levelButtons: Map<LogLevel, HTMLButtonElement>;
  updateLevelCounts(counts?: LevelCounts): void;
}

export function createLargeLogToolbar(
  mode: StreamFileMode,
  totalSizeLabel: string,
  copy: LargeLogCopy,
): LargeLogToolbar {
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

  return {
    element: toolbar,
    searchInput,
    regexBtn,
    caseBtn,
    searchBtn,
    stopBtn,
    clearBtn,
    topBtn,
    endBtn,
    encodingSelect,
    levelButtons,
    updateLevelCounts(counts?: LevelCounts) {
      for (const [level, btn] of levelButtons) {
        const count = counts ? counts[level] : 0;
        btn.textContent = counts && count > 0
          ? `${level.toUpperCase()} (${count.toLocaleString()})`
          : level.toUpperCase();
      }
    },
  };
}

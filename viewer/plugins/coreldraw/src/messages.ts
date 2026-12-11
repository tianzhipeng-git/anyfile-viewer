import { selectMessages, type Locale } from "@anyfile/viewer-protocol";

export interface CorelDrawCopy {
  readonly reading: string;
  readonly engine: string;
  readonly rendering: string;
  readonly ready: string;
  readonly invalid: string;
  readonly limit: string;
  readonly unsupported: string;
  readonly noOutline: string;
  readonly renderFailed: string;
}

const COPY: Record<"en" | "zh-CN", CorelDrawCopy> = {
  en: {
    reading: "Reading CorelDRAW drawing…",
    engine: "Loading CorelDRAW engine…",
    rendering: "Rendering CorelDRAW pages…",
    ready: "CorelDRAW drawing ready.",
    invalid: "This file is not a valid or supported CorelDRAW (.cdr / .cmx) drawing.",
    limit: "This CorelDRAW drawing exceeds the browser size, page, or output limits.",
    unsupported: "This browser cannot load the WebAssembly CorelDRAW engine.",
    noOutline: "This CorelDRAW drawing does not include an outline.",
    renderFailed: "Could not render this CorelDRAW page.",
  },
  "zh-CN": {
    reading: "正在读取 CorelDRAW 图形…",
    engine: "正在加载 CorelDRAW 引擎…",
    rendering: "正在渲染 CorelDRAW 页面…",
    ready: "CorelDRAW 图形已就绪。",
    invalid: "此文件不是有效或受支持的 CorelDRAW（.cdr / .cmx）矢量文件。",
    limit: "此 CorelDRAW 文件超出了浏览器文件大小、页数或输出限制。",
    unsupported: "当前浏览器无法加载 WebAssembly CorelDRAW 引擎。",
    noOutline: "此 CorelDRAW 文件不包含大纲目录。",
    renderFailed: "无法渲染此 CorelDRAW 页面。",
  },
};

export function coreldrawCopy(locale: Locale): CorelDrawCopy {
  return selectMessages(locale, COPY);
}

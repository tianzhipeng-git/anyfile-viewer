import { selectMessages, type Locale } from "@anyfile/viewer-protocol";

export interface PublisherCopy {
  readonly reading: string;
  readonly engine: string;
  readonly rendering: string;
  readonly ready: string;
  readonly noOutline: string;
  readonly renderFailed: string;
  readonly invalid: string;
  readonly limit: string;
  readonly unsupported: string;
}

const EN: PublisherCopy = {
  reading: "Reading Publisher document…",
  engine: "Loading Publisher engine…",
  rendering: "Rendering publication pages…",
  ready: "Read-only local preview; fonts or embedded effects may differ from Microsoft Publisher.",
  noOutline: "This publication does not include an outline.",
  renderFailed: "Could not render this publication page.",
  invalid: "This file is not a valid or supported Microsoft Publisher (.pub) document.",
  limit: "This Publisher file exceeds the local size, page, or output limit.",
  unsupported: "This browser environment cannot run the local Publisher WebAssembly Worker.",
};

const ZH_CN: PublisherCopy = {
  reading: "正在读取 Publisher 文档…",
  engine: "正在加载 Publisher 引擎…",
  rendering: "正在渲染出版物页面…",
  ready: "本地只读预览；部分字体或专有排版效果可能与 Microsoft Publisher 略有差异。",
  noOutline: "该出版物不包含目录大纲。",
  renderFailed: "无法渲染此出版物页面。",
  invalid: "该文件不是有效或受支持的 Microsoft Publisher (.pub) 文档。",
  limit: "该 Publisher 文件超出了本地大小、页数或输出上限。",
  unsupported: "当前浏览器环境无法运行本地 Publisher WebAssembly Worker。",
};

export function publisherCopy(locale: Locale): PublisherCopy {
  return selectMessages(locale, { en: EN, "zh-CN": ZH_CN });
}

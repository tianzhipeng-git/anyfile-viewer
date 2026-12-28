import {
  ViewerError,
  abortError,
  isViewerAbortError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
} from "@anyfile/viewer-protocol";
import type { InspectorShell } from "@anyfile/viewer-ui";

import { captureOpenDocument } from "./capture";
import { openDocumentManifest } from "./manifest";
import { parseOdfDocument, type OdfDocument } from "./odf-model";
import { ODF_LIMITS, OdfEncryptedError, OdfInvalidError, openOdfPackage, type OdfPackage } from "./odf-package";
import { renderOpenDocument, type OpenDocumentCopy } from "./ui";

const messages: Record<"en" | "zh-CN", OpenDocumentCopy & {
  readonly reading: string;
  readonly parsing: string;
  readonly ready: string;
  readonly invalid: string;
  readonly limit: string;
  readonly encrypted: string;
  readonly unsupported: string;
}> = {
  en: {
    reading: "Reading OpenDocument package…",
    parsing: "Parsing document structure…",
    ready: "OpenDocument file opened",
    invalid: "The file is not a readable OpenDocument Text (.odt) or Presentation (.odp) file.",
    limit: "The OpenDocument file exceeds browser safety limits.",
    encrypted: "Password-protected OpenDocument files are not supported.",
    unsupported: "This browser cannot decompress the OpenDocument package.",
    odtSubtitle: "OpenDocument Text",
    odpSubtitle: "OpenDocument Presentation",
    slides: (count) => `${count} ${count === 1 ? "slide" : "slides"}`,
    paragraphs: (count) => `${count} ${count === 1 ? "paragraph" : "paragraphs"}`,
    tables: (count) => `${count} ${count === 1 ? "table" : "tables"}`,
    images: (count) => `${count} ${count === 1 ? "image" : "images"}`,
    author: "Author",
    subject: "Subject",
    modified: "Modified",
    generator: "Generator",
    outline: "Outline",
    slide: (index) => `Slide ${index}`,
    hiddenSlide: "Hidden",
    speakerNotes: "Speaker notes",
    comments: "Comments",
    footnotes: "Footnotes",
    endnotes: "Endnotes",
    headersFooters: "Headers & footers",
    savedPreview: "Saved preview",
    emptySlide: "No text on this slide.",
    noText: "No readable text was found in this document.",
    limitation: "Structured read-only view: headings, text styling, lists, tables, notes and embedded raster images are shown; exact pagination, vector drawings and animations are not reproduced.",
  },
  "zh-CN": {
    reading: "正在读取 OpenDocument 文档包…",
    parsing: "正在解析文档结构…",
    ready: "OpenDocument 文件已打开",
    invalid: "文件不是可读取的 OpenDocument 文稿（.odt）或演示文稿（.odp）。",
    limit: "OpenDocument 文件超过浏览器安全资源上限。",
    encrypted: "暂不支持带密码保护的 OpenDocument 文件。",
    unsupported: "当前浏览器无法解压 OpenDocument 文档包。",
    odtSubtitle: "OpenDocument 文稿",
    odpSubtitle: "OpenDocument 演示文稿",
    slides: (count) => `${count} 张幻灯片`,
    paragraphs: (count) => `${count} 个段落`,
    tables: (count) => `${count} 个表格`,
    images: (count) => `${count} 张图片`,
    author: "作者",
    subject: "主题",
    modified: "修改时间",
    generator: "生成软件",
    outline: "目录大纲",
    slide: (index) => `第 ${index} 张幻灯片`,
    hiddenSlide: "已隐藏",
    speakerNotes: "演讲者备注",
    comments: "批注",
    footnotes: "脚注",
    endnotes: "尾注",
    headersFooters: "页眉与页脚",
    savedPreview: "保存时的预览图",
    emptySlide: "此幻灯片没有文本。",
    noText: "文档中没有找到可读取的文本。",
    limitation: "结构化只读视图：展示标题、文字样式、列表、表格、备注与内嵌位图；不还原精确分页、矢量图形与动画效果。",
  },
};

function safeRasterMime(path: string): string | null {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".bmp")) return "image/bmp";
  return null;
}

async function extractRasterImages(
  pkg: OdfPackage,
  doc: OdfDocument,
  urls: string[],
  signal: AbortSignal,
): Promise<{ readonly images: Map<string, string>; readonly thumbnailUrl?: string }> {
  const paths = new Set<string>(doc.imagePaths);
  if (doc.thumbnailPath) paths.add(doc.thumbnailPath);

  const images = new Map<string, string>();
  let budget: number = ODF_LIMITS.maxImageBytes;

  for (const path of paths) {
    if (signal.aborted) throw abortError();
    const mime = safeRasterMime(path);
    if (!mime) continue;
    const size = pkg.size(path);
    if (size === undefined || size === 0 || size > ODF_LIMITS.maxSingleImageBytes || size > budget) continue;
    budget -= size;
    try {
      const bytes = await pkg.readBinary(path, size);
      const blob = new Blob([bytes.slice()], { type: mime });
      const url = URL.createObjectURL(blob);
      urls.push(url);
      images.set(path, url);
    } catch (error) {
      if (isViewerAbortError(error)) throw error;
    }
  }

  const thumbnailUrl = doc.thumbnailPath ? images.get(doc.thumbnailPath) : undefined;
  return { images, thumbnailUrl };
}

async function openOpenDocument(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, reportProgress, signal } = context;
  const copy = selectMessages(context.locale, messages);
  const urls: string[] = [];
  let shell: InspectorShell | undefined;
  let pkg: OdfPackage | undefined;
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    shell?.dispose();
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  };

  try {
    if (signal.aborted) throw abortError();
    if (file.size > ODF_LIMITS.maxInputBytes) {
      throw new ViewerError("resource-limit", copy.limit);
    }
    if (typeof DecompressionStream === "undefined") {
      throw new ViewerError("unsupported-environment", copy.unsupported);
    }

    reportProgress({ stage: "reading", message: copy.reading, loaded: 0, total: file.size });
    pkg = await openOdfPackage(file, signal);

    reportProgress({ stage: "parsing", message: copy.parsing, loaded: file.size, total: file.size });
    const doc = await parseOdfDocument(pkg);
    const { images, thumbnailUrl } = await extractRasterImages(pkg, doc, urls, signal);

    if (signal.aborted || disposed) throw abortError();
    shell = renderOpenDocument(file.name, doc, thumbnailUrl, images, copy);
    container.append(shell.root);
    signal.addEventListener("abort", dispose, { once: true });
    reportProgress({ stage: "ready", message: copy.ready });
    context.reportPreview?.({ outcome: "success", kind: "static" });
    return {
      dispose,
      captureImage(options) {
        if (disposed) return Promise.reject(new ViewerError("open-failed", "OpenDocument viewer has been disposed."));
        return captureOpenDocument(doc, images, copy, options, signal, () => disposed);
      },
    };
  } catch (error) {
    dispose();
    if (signal.aborted || isViewerAbortError(error)) throw abortError();
    if (error instanceof ViewerError) throw error;
    if (error instanceof OdfEncryptedError) {
      throw new ViewerError("open-failed", copy.encrypted, { cause: error });
    }
    if (error instanceof OdfInvalidError) {
      throw new ViewerError("invalid-file", copy.invalid, { cause: error });
    }
    throw new ViewerError("invalid-file", copy.invalid, { cause: error });
  } finally {
    await pkg?.dispose();
  }
}

export const openDocumentViewer: FileViewerPlugin = {
  manifest: openDocumentManifest,
  open: openOpenDocument,
};

export { openDocumentManifest } from "./manifest";

import {
  AgentError,
  ViewerError,
  isViewerAbortError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
} from "@anyfile/viewer-protocol";

import { ProtectedBookError } from "@anyfile/viewer-zip/book-source";
import { readMemberBytes } from "./extract-members";
import { archiveMetadataManifest } from "./manifest";
import { identifyArchive, parseArchive } from "./parse";
import { buildSevenZipMetadata, parseSevenZipStartHeader } from "./parsers/seven-zip";
import { RangeReader } from "./range-reader";
import { openSevenZipWorker, type SevenZipSession } from "./seven-zip-client";
import type { ArchiveEntry } from "./types";
import { createArchiveView } from "./ui";

const MAX_NESTED_PREVIEW_BYTES = 64 * 1024 * 1024;

async function openArchive(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, openNestedFile, reportPreview, reportProgress, signal } = context;
  const copy = selectMessages(context.locale, { "zh-CN": {
    empty: "空文件不包含可读取的归档元数据。", reading: "正在识别压缩格式…", ready: "归档元数据已打开",
    invalid: "文件已损坏，或不是受支持的压缩格式。", limit: "归档元数据超过浏览器安全上限。",
    unsupported: "当前浏览器不支持处理这个归档格式。",
    previewEncrypted: "无法预览已加密的归档条目。",
    previewLimit: "该条目超过 64 MiB 浏览器内嵌预览上限。",
    previewUnsupported: "暂不支持预览此压缩方式的归档条目。",
    previewFailed: "无法解压该条目以供预览。",
  }, en: {
    empty: "An empty file does not contain readable archive metadata.", reading: "Identifying archive format…", ready: "Archive metadata opened",
    invalid: "The file is damaged or is not a supported archive format.", limit: "The archive metadata exceeds browser safety limits.",
    unsupported: "This browser cannot process this archive format.",
    previewEncrypted: "Encrypted archive entries cannot be previewed.",
    previewLimit: "This entry exceeds the 64 MiB browser preview limit.",
    previewUnsupported: "Preview is not supported for this entry's compression method.",
    previewFailed: "Unable to extract this entry for preview.",
  } });
  const reader = new RangeReader(file, signal);
  let view: ReturnType<typeof createArchiveView> | undefined;
  let sevenZip: SevenZipSession | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", abort);
    sevenZip?.dispose();
    view?.dispose();
  };
  const abort = () => dispose();
  try {
    if (file.size === 0) throw new ViewerError("invalid-file", copy.empty);
    reportProgress({ stage: "reading", message: copy.reading });
    const format = await identifyArchive(file, reader);
    reportProgress({ stage: "parsing", message: selectMessages(context.locale, { en: "Reading archive metadata…", "zh-CN": "正在读取归档元数据…" }) });
    let metadata;
    if (format.id === "7z") {
      const startHeader = await parseSevenZipStartHeader(reader);
      sevenZip = await openSevenZipWorker(file, signal);
      metadata = buildSevenZipMetadata(format, startHeader, sevenZip.listed);
    } else {
      metadata = await parseArchive(file, reader, format, signal);
    }
    if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
    const canPreviewMembers = Boolean(openNestedFile) && metadata.kind === "archive" && format.id !== "rar";
    const onPreviewEntry = canPreviewMembers
      ? async (entry: ArchiveEntry) => {
          try {
            const bytes = sevenZip
              ? await sevenZip.readEntry(entry.path, MAX_NESTED_PREVIEW_BYTES, signal)
              : await readMemberBytes(file, format, entry, MAX_NESTED_PREVIEW_BYTES, signal);
            if (disposed || signal.aborted) return;
            const baseName = entry.path.split(/[/\\]/).filter(Boolean).pop() || "entry";
            openNestedFile?.({ file: new File([bytes], baseName), label: entry.path });
          } catch (error) {
            if (isViewerAbortError(error)) throw error;
            if (error instanceof ProtectedBookError) throw new Error(copy.previewEncrypted);
            if (error instanceof AgentError) {
              if (error.code === "encrypted-file") throw new Error(copy.previewEncrypted);
              if (error.code === "resource-limit") throw new Error(copy.previewLimit);
              if (error.code === "unsupported-capability") throw new Error(copy.previewUnsupported);
            }
            if (error instanceof ViewerError && error.code === "resource-limit") {
              throw new Error(copy.previewLimit);
            }
            throw new Error(copy.previewFailed);
          }
        }
      : undefined;
    view = createArchiveView(file.name, metadata, context.locale, { onPreviewEntry });
    container.append(view.root);
    signal.addEventListener("abort", abort, { once: true });
    reportProgress({ stage: "ready", message: copy.ready });
    reportPreview?.({ outcome: "success", kind: "structure" });
    return { dispose };
  } catch (error) {
    dispose();
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    const code = error instanceof ViewerError ? error.code : "invalid-file";
    const fallback = code === "resource-limit" ? copy.limit : code === "unsupported-environment" ? copy.unsupported : copy.invalid;
    const message = selectMessages(context.locale, {
      en: fallback,
      "zh-CN": error instanceof ViewerError ? error.message : fallback,
    });
    throw new ViewerError(code, message, { cause: error });
  }
}

export const archiveMetadataViewer: FileViewerPlugin = {
  manifest: archiveMetadataManifest,
  open: openArchive,
};

export { archiveMetadataManifest } from "./manifest";
export { RangeReader } from "./range-reader";

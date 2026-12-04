import {
  ViewerError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
  abortError,
} from "@anyfile/viewer-protocol";

import { parseKritaMaindoc, parseOraStackXml } from "./model";
import { oraKritaManifest } from "./manifest";
import { ORA_KRITA_LIMITS, OraKritaPackage, PackageEncryptedError, PackageLimitError } from "./package";
import { detectLayeredLayout } from "./probe";
import { createOraKritaElements } from "./ui";
import { OraKritaViewport } from "./viewport";
import { countLayers, type LayerTree } from "./types";

const MAX_INPUT_BYTES = ORA_KRITA_LIMITS.archiveBytes;

const messages = {
  en: {
    reading: "Reading layered image…", parsing: "Parsing layer stack…", decoding: "Decoding composite image…",
    ready: "Layered image opened",
    invalid: "The file is not a readable OpenRaster or Krita document.",
    limit: "The layered image exceeds browser safety limits.",
    encrypted: "Password-protected layered files are not supported.",
    unsupported: "This browser cannot decompress the layered image.",
    noImage: "The layer stack was read, but the file has no saved composite preview to display.",
  },
  "zh-CN": {
    reading: "正在读取分层图像…", parsing: "正在解析图层结构…", decoding: "正在解码合成图…",
    ready: "分层图像已打开",
    invalid: "文件不是可读取的 OpenRaster 或 Krita 文档。",
    limit: "分层图像超过浏览器安全资源上限。",
    encrypted: "暂不支持带密码保护的分层文件。",
    unsupported: "当前浏览器无法解压该分层图像。",
    noImage: "已读取图层结构，但文件没有可显示的合成预览图。",
  },
};

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

/** Loads the flattened composite, falling back to thumbnails. */
async function loadComposite(pkg: OraKritaPackage, name: string): Promise<ImageBitmap | undefined> {
  const candidates = ["mergedimage.png", "Thumbnails/thumbnail.png", "preview.png"];
  for (const path of candidates) {
    if (!pkg.has(path)) continue;
    const blob = await pkg.blob(path, "image/png");
    if (blob.size === 0) continue;
    return await createImageBitmap(blob);
  }
  return undefined;
}

async function openOraKrita(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, reportProgress, signal } = context;
  const copy = selectMessages(context.locale, messages);
  const ext = extensionOf(file.name);
  let pkg: OraKritaPackage | undefined;
  let viewport: OraKritaViewport | undefined;
  let root: HTMLElement | undefined;
  let bitmap: ImageBitmap | undefined;
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    viewport?.dispose();
    bitmap?.close();
    root?.remove();
    void pkg?.close();
  };

  try {
    if (signal.aborted) throw abortError();
    if (ext !== ".ora" && ext !== ".kra") throw new ViewerError("invalid-file", copy.invalid);
    if (file.size > MAX_INPUT_BYTES) throw new ViewerError("resource-limit", copy.limit);
    if (typeof createImageBitmap === "undefined" || typeof DecompressionStream === "undefined") {
      throw new ViewerError("unsupported-environment", copy.unsupported);
    }
    reportProgress({ stage: "reading", message: copy.reading });
    pkg = await OraKritaPackage.open(file, signal);
    const layout = detectLayeredLayout(pkg.names);
    if (!layout) throw new ViewerError("invalid-file", copy.invalid);

    reportProgress({ stage: "parsing", message: copy.parsing });
    const xml = await pkg.text(layout === "ora" ? "stack.xml" : "maindoc.xml");
    const tree: LayerTree = layout === "ora" ? parseOraStackXml(xml) : parseKritaMaindoc(xml);

    reportProgress({ stage: "rendering", message: copy.decoding });
    bitmap = await loadComposite(pkg, file.name);
    if (signal.aborted) throw abortError();

    const elements = createOraKritaElements(file.name, tree, countLayers(tree.layers), context.locale);
    context.container.append(elements.root);
    root = elements.root;
    signal.addEventListener("abort", dispose, { once: true });

    if (bitmap) {
      viewport = new OraKritaViewport(elements);
      viewport.setBitmap(bitmap);
      bitmap = undefined; // ownership transferred to the viewport
    } else {
      const notice = document.createElement("p");
      notice.className = "anyfile-ora-krita__empty";
      notice.setAttribute("role", "status");
      notice.textContent = copy.noImage;
      elements.viewport.append(notice);
    }

    reportProgress({ stage: "ready", message: copy.ready });
    context.reportPreview?.({ outcome: "success", kind: "static" });
    return { dispose };
  } catch (error) {
    dispose();
    if (signal.aborted || (error instanceof DOMException && error.name === "AbortError")) throw abortError();
    if (error instanceof ViewerError) throw error;
    if (error instanceof PackageEncryptedError) throw new ViewerError("open-failed", copy.encrypted, { cause: error });
    if (error instanceof PackageLimitError) throw new ViewerError("resource-limit", copy.limit, { cause: error });
    throw new ViewerError("invalid-file", copy.invalid, { cause: error });
  }
}

export const oraKritaViewer: FileViewerPlugin = {
  manifest: oraKritaManifest,
  open: openOraKrita,
};

export { oraKritaManifest } from "./manifest";

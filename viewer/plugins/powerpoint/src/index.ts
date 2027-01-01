import { PptxViewer, RECOMMENDED_ZIP_LIMITS } from "@aiden0z/pptx-renderer";
import {
  ViewerError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
  abortError,
  readBlob,
} from "@anyfile/viewer-protocol";
import { openOoxmlPackage } from "@anyfile/word-viewer/ooxml";

import { readPresentationAnnotations, type SlideAnnotations } from "./annotations";
import { capturePowerpointSlide } from "./capture";
import { powerpointManifest } from "./manifest";

const MAX_FILE_BYTES = 128 * 1024 * 1024;
const PLUGIN_ID = "powerpoint-presentation";

function getCopy(locale: OpenViewerContext["locale"]) {
  return selectMessages(locale, { "zh-CN": {
    reading: "正在读取 PowerPoint 演示文稿…",
    rendering: "正在渲染幻灯片…",
    invalid: "文件内容不是有效的 PPTX 演示文稿。",
    tooLarge: "PowerPoint 演示文稿超过浏览器安全资源上限。",
    ready: "PowerPoint 演示文稿已打开",
    speakerNotes: "演讲者备注",
    comments: "批注",
  }, en: {
    reading: "Reading PowerPoint presentation…",
    rendering: "Rendering slides…",
    invalid: "The file is not a valid PPTX presentation.",
    tooLarge: "The PowerPoint presentation exceeds the browser-safe resource limit.",
    ready: "PowerPoint presentation opened",
    speakerNotes: "Speaker notes",
    comments: "Comments",
  } });
}

type PowerpointCopy = ReturnType<typeof getCopy>;

function createAnnotationsElement(copy: PowerpointCopy, annotations: SlideAnnotations): HTMLElement | null {
  if (annotations.notes.length === 0 && annotations.comments.length === 0) return null;
  const box = document.createElement("div");
  box.className = "anyfile-powerpoint-viewer__annotations";
  if (annotations.notes.length > 0) {
    const section = document.createElement("section");
    const heading = document.createElement("h3");
    heading.textContent = copy.speakerNotes;
    section.append(heading);
    for (const line of annotations.notes) {
      const paragraph = document.createElement("p");
      paragraph.textContent = line;
      section.append(paragraph);
    }
    box.append(section);
  }
  if (annotations.comments.length > 0) {
    const section = document.createElement("section");
    const heading = document.createElement("h3");
    heading.textContent = copy.comments;
    section.append(heading);
    for (const comment of annotations.comments) {
      const paragraph = document.createElement("p");
      const meta = document.createElement("strong");
      meta.className = "anyfile-powerpoint-viewer__annotation-meta";
      meta.textContent = comment.date ? `${comment.author}, ${comment.date}: ` : `${comment.author}: `;
      paragraph.append(meta, comment.text);
      section.append(paragraph);
    }
    box.append(section);
  }
  return box;
}

async function loadAnnotations(file: File, signal: AbortSignal): Promise<readonly SlideAnnotations[]> {
  const pkg = await openOoxmlPackage({ file, signal }, PLUGIN_ID, "PPTX");
  try {
    return await readPresentationAnnotations(pkg, signal);
  } finally {
    await pkg.dispose();
  }
}

function createViewerRoot(fileName: string) {
  const root = document.createElement("div");
  root.className = "anyfile-powerpoint-viewer";
  const style = document.createElement("style");
  style.textContent = `
    .anyfile-powerpoint-viewer { display:flex; min-height:100%; width:100%; flex-direction:column; overflow:hidden; background:#e5e7eb; color:#111827; font-family:var(--viewer-font-family,system-ui); }
    .anyfile-powerpoint-viewer__toolbar { display:flex; min-height:48px; align-items:center; padding:8px 14px; border-bottom:1px solid var(--viewer-border,#d1d5db); background:var(--viewer-background,#fff); }
    .anyfile-powerpoint-viewer__name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .anyfile-powerpoint-viewer__slides { min-height:560px; flex:1; overflow:auto; padding:24px; }
    .anyfile-powerpoint-viewer__annotations { box-sizing:border-box; margin-top:8px; padding:10px 12px; border:1px solid var(--viewer-border,#d1d5db); border-radius:6px; background:var(--viewer-background,#fff); color:var(--viewer-foreground,#111827); font-size:13px; line-height:1.5; overflow-wrap:anywhere; }
    .anyfile-powerpoint-viewer__annotations section + section { margin-top:10px; }
    .anyfile-powerpoint-viewer__annotations h3 { margin:0 0 4px; font-size:11px; font-weight:600; letter-spacing:.04em; text-transform:uppercase; color:var(--viewer-muted,#4b5563); }
    .anyfile-powerpoint-viewer__annotations p { margin:0 0 4px; white-space:pre-wrap; }
    .anyfile-powerpoint-viewer__annotations p:last-child { margin-bottom:0; }
    .anyfile-powerpoint-viewer__annotation-meta { font-weight:600; }
  `;
  const toolbar = document.createElement("div");
  toolbar.className = "anyfile-powerpoint-viewer__toolbar";
  const name = document.createElement("strong");
  name.className = "anyfile-powerpoint-viewer__name";
  name.textContent = fileName;
  name.title = fileName;
  toolbar.append(name);
  const slides = document.createElement("div");
  slides.className = "anyfile-powerpoint-viewer__slides";
  root.append(style, toolbar, slides);
  return { root, slides };
}

async function openPowerpoint(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, reportProgress, signal } = context;
  const copy = getCopy(context.locale);
  const { root, slides } = createViewerRoot(file.name);
  let disposed = false;
  let viewer: PptxViewer | undefined;
  let annotations: readonly SlideAnnotations[] | undefined;
  const annotationAbort = new AbortController();

  const applyAnnotations = () => {
    if (disposed || !annotations) return;
    for (let index = 0; index < annotations.length; index += 1) {
      const annotation = annotations[index]!;
      if (annotation.notes.length === 0 && annotation.comments.length === 0) continue;
      const item = slides.querySelector<HTMLElement>(`[data-slide-index="${index}"]`);
      if (!item) continue;
      if (Array.from(item.children).some((child) => child.classList.contains("anyfile-powerpoint-viewer__annotations"))) continue;
      const element = createAnnotationsElement(copy, annotation);
      if (!element) continue;
      const wrapper = item.firstElementChild as HTMLElement | null;
      if (wrapper?.style.width) element.style.width = wrapper.style.width;
      item.append(element);
    }
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    annotationAbort.abort();
    signal.removeEventListener("abort", dispose);
    if (viewer && typeof viewer.removeEventListener === "function") {
      viewer.removeEventListener("rendercomplete", applyAnnotations);
    }
    viewer?.destroy();
    root.remove();
  };

  try {
    if (signal.aborted) throw abortError();
    if (file.size > MAX_FILE_BYTES) {
      throw new ViewerError("resource-limit", copy.tooLarge);
    }
    reportProgress({ stage: "reading", message: copy.reading, loaded: 0, total: file.size });
    const header = await readBlob(file.slice(0, 4), signal);
    if (header.byteLength < 4 || header[0] !== 0x50 || header[1] !== 0x4b || header[2] !== 0x03 || header[3] !== 0x04) {
      throw new ViewerError("invalid-file", copy.invalid);
    }

    container.append(root);
    signal.addEventListener("abort", dispose, { once: true });
    reportProgress({ stage: "rendering", message: copy.rendering, loaded: file.size, total: file.size });
    viewer = await PptxViewer.open(file, slides, {
      fitMode: "contain",
      lazyMedia: true,
      lazySlides: true,
      listOptions: { batchSize: 4, initialSlides: 4, windowed: true },
      pdfjs: false,
      renderMode: "list",
      scrollContainer: slides,
      signal,
      zipLimits: RECOMMENDED_ZIP_LIMITS,
    });
    if (signal.aborted || disposed) {
      viewer.destroy();
      viewer = undefined;
      throw abortError();
    }
    if (typeof viewer.addEventListener === "function") viewer.addEventListener("rendercomplete", applyAnnotations);
    const annotationSignal = typeof AbortSignal.any === "function"
      ? AbortSignal.any([signal, annotationAbort.signal])
      : signal;
    void loadAnnotations(file, annotationSignal)
      .then((loaded) => {
        if (disposed || annotationSignal.aborted) return;
        annotations = loaded;
        applyAnnotations();
      })
      .catch(() => {
        // Speaker notes and comments are optional annotations; keep the slide view usable when they cannot be read.
      });
    reportProgress({ stage: "ready", message: copy.ready });
    context.reportPreview?.({ outcome: "success", kind: "static" });
    return {
      dispose,
      captureImage(options) {
        if (disposed || !viewer) return Promise.reject(new ViewerError("open-failed", "PowerPoint viewer has been disposed."));
        return capturePowerpointSlide(root, slides, viewer, options, signal);
      },
    };
  } catch (error) {
    dispose();
    if (error instanceof ViewerError || (error instanceof DOMException && error.name === "AbortError")) {
      throw error;
    }
    throw new ViewerError("invalid-file", copy.invalid, { cause: error });
  }
}

export const powerpointViewer: FileViewerPlugin = {
  manifest: powerpointManifest,
  open: openPowerpoint,
};

export { powerpointManifest } from "./manifest";

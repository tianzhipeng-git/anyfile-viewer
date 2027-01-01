import type ace from "ace-builds";
import {
  ViewerError,
  abortError,
  readBlob,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
} from "@anyfile/viewer-protocol";

import { ENCODING_OPTIONS, createDecoder } from "./encodings";
import { openLargeText } from "./large-text";
import { codeManifest } from "./manifest";
import { modeForFileName, type AceMode } from "./modes";
import { ACE_FULL_LOAD_MAX_BYTES, MAX_FILE_BYTES } from "./text-window";

const aceModeModules: Partial<Record<AceMode, () => Promise<unknown>>> = {};

function modeModule(mode: AceMode) {
  return aceModeModules[mode] ??= () => import(`ace-builds/src-noconflict/mode-${mode}.js`);
}

function installAceStyles() {
  const style = document.createElement("style");
  style.textContent = `
    .anyfile-code-viewer { box-sizing:border-box; display:flex; flex-direction:column; min-height:100%; height:100%; width:100%; overflow:hidden; background:var(--viewer-background,#fff); color:var(--viewer-foreground,#111); }
    .anyfile-code-viewer__toolbar { flex:none; display:flex; align-items:center; gap:8px; padding:6px 12px; border-bottom:1px solid var(--viewer-border,#ddd); background:var(--viewer-surface,color-mix(in srgb,var(--viewer-background,#fff) 94%,var(--viewer-foreground,#111))); font-size:12px; line-height:1.4; }
    .anyfile-code-viewer__toolbar label { color:color-mix(in srgb,var(--viewer-foreground,#111) 70%,transparent); }
    .anyfile-code-viewer__encoding { appearance:auto; border:1px solid var(--viewer-border,#ddd); border-radius:6px; background:var(--viewer-background,#fff); color:var(--viewer-foreground,#111); padding:2px 6px; font:inherit; }
    .anyfile-code-viewer__editor { flex:1; min-height:0; min-width:0; position:relative; }
    .anyfile-code-viewer .ace_editor { position:relative; width:100%; height:100%; font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Liberation Mono","Courier New",monospace; }
    .anyfile-code-viewer .ace_gutter { background:color-mix(in srgb,var(--viewer-background,#fff) 92%,var(--viewer-foreground,#111)); color:color-mix(in srgb,var(--viewer-foreground,#111) 45%,transparent); }
    .anyfile-code-viewer .ace_gutter-cell { padding-left:16px; padding-right:12px; }
    .anyfile-code-viewer .ace_scroller { background:var(--viewer-background,#fff); }
    .anyfile-code-viewer .ace_cursor { display:none; }
    .anyfile-code-viewer .ace_selection { background:color-mix(in srgb,var(--viewer-accent,#2563eb) 22%,transparent); }
    .anyfile-code-viewer .ace_search { background:var(--viewer-background,#fff); color:var(--viewer-foreground,#111); border:1px solid var(--viewer-border,#ddd); }
  `;
  document.head.append(style);
  return () => style.remove();
}

async function openAceCode(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, locale, reportProgress, reportPreview, signal } = context;
  const copy = selectMessages(locale, {
    "zh-CN": {
      reading: "正在读取文本…",
      loading: (mode: string) => `正在加载 ${mode}…`,
      ready: "代码文件已打开",
      failed: "无法打开代码或文本文件。",
      encodingLabel: "编码",
    },
    en: {
      reading: "Reading text…",
      loading: (mode: string) => `Loading ${mode}…`,
      ready: "Code file opened",
      failed: "Unable to open this code or text file.",
      encodingLabel: "Encoding",
    },
  });

  const root = document.createElement("div");
  root.className = "anyfile-code-viewer";
  let editor: ace.Ace.Editor | undefined;
  const removeStyles = installAceStyles();
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    editor?.destroy();
    editor = undefined;
    signal.removeEventListener("abort", dispose);
    root.remove();
    removeStyles();
  };

  try {
    reportProgress({ stage: "reading", message: copy.reading, total: file.size });
    const bytes = await readBlob(file, signal);
    if (signal.aborted) throw abortError();
    const mode = modeForFileName(file.name);
    reportProgress({ stage: "loading", message: copy.loading(mode) });
    const { default: aceRuntime } = await import("ace-builds");
    await Promise.all([
      import("ace-builds/src-noconflict/ext-searchbox"),
      modeModule(mode)(),
    ]);
    if (signal.aborted) throw abortError();

    const decode = (selection: string) =>
      (createDecoder(selection, bytes.subarray(0, 3)) ?? new TextDecoder()).decode(bytes);

    const toolbar = document.createElement("div");
    toolbar.className = "anyfile-code-viewer__toolbar";
    const encodingLabel = document.createElement("label");
    encodingLabel.textContent = copy.encodingLabel;
    const encodingSelect = document.createElement("select");
    encodingSelect.className = "anyfile-code-viewer__encoding";
    for (const option of ENCODING_OPTIONS) {
      const opt = document.createElement("option");
      opt.value = option.value;
      opt.textContent = option.label;
      encodingSelect.append(opt);
    }
    encodingLabel.append(encodingSelect);
    toolbar.append(encodingLabel);

    const editorHost = document.createElement("div");
    editorHost.className = "anyfile-code-viewer__editor";
    root.append(toolbar, editorHost);

    container.replaceChildren(root);
    editor = aceRuntime.edit(editorHost);
    editor.setValue(decode(""), -1);
    encodingSelect.addEventListener("change", () => {
      editor?.setValue(decode(encodingSelect.value), -1);
    });
    editor.setReadOnly(true);
    editor.setOption("showPrintMargin", false);
    editor.setOption("highlightActiveLine", false);
    editor.setOption("highlightSelectedWord", false);
    editor.setOption("wrap", false);
    editor.setOption("displayIndentGuides", false);
    editor.setOption("useWorker", false);
    editor.session.setMode(`ace/mode/${mode}`);
    editor.session.setUseWrapMode(false);
    editor.renderer.setScrollMargin(8, 8, 0, 0);
    signal.addEventListener("abort", dispose, { once: true });
    reportProgress({ stage: "ready", message: copy.ready });
    if (!disposed && !signal.aborted) reportPreview?.({ outcome: "success", kind: "static" });
    return { dispose };
  } catch (error) {
    dispose();
    if (error instanceof ViewerError || (error instanceof DOMException && error.name === "AbortError")) throw error;
    throw new ViewerError("open-failed", copy.failed, { cause: error });
  }
}

async function openCode(context: OpenViewerContext): Promise<ViewerController> {
  const { file, locale, signal } = context;
  const copy = selectMessages(locale, {
    "zh-CN": { tooLarge: "文件超过 256 MiB，浏览器无法安全预览。" },
    en: { tooLarge: "Files larger than 256 MiB cannot be previewed safely in the browser." },
  });
  if (signal.aborted) throw abortError();
  if (file.size > MAX_FILE_BYTES) {
    throw new ViewerError("resource-limit", copy.tooLarge, { cause: file.size });
  }
  if (file.size > ACE_FULL_LOAD_MAX_BYTES) {
    return openLargeText(context);
  }
  return openAceCode(context);
}

export const codeViewer: FileViewerPlugin = { manifest: codeManifest, open: openCode };
export { codeManifest } from "./manifest";
export { modeForFileName } from "./modes";
export { ACE_FULL_LOAD_MAX_BYTES, MAX_FILE_BYTES } from "./text-window";

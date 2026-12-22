import {
  ViewerError,
  selectMessages,
  type FileViewerPlugin,
  type OpenViewerContext,
  type ViewerController,
  abortError,
} from "@anyfile/viewer-protocol";
import { AudioVisualizer } from "@anyfile/viewer-rendering/audio";
import { attachMediaSubtitles, type MediaSubtitlesController } from "@anyfile/viewer-rendering/media-subtitles";

import { inspectBrowserAudioFile } from "./inspect";
import { browserAudioManifest } from "./manifest";
import { MediaLoadError, waitForAudioData } from "./media-load";
import { createAudioViewerElements, updateAudioMetadata } from "./ui";

function copyFor(locale: OpenViewerContext["locale"]) {
  return selectMessages(locale, { "zh-CN": {
    reading: "正在检查音频容器与编码…", loading: "正在使用浏览器加载音频…", ready: "音频已打开",
    invalid: "文件不是有效、完整且受支持的音频。", unsupported: "当前浏览器或系统不能播放这个音频组合。", failed: "浏览器无法加载这个音频。",
    visualizer: "音频可视化效果，激活可在频谱与波形之间切换",
  }, en: {
    reading: "Inspecting the audio container and codec…", loading: "Loading the audio in the browser…", ready: "Audio opened",
    invalid: "The file is not valid, complete supported audio.", unsupported: "This browser or system cannot play this audio combination.", failed: "The browser could not load this audio.",
    visualizer: "Audio visualisation. Activate to switch between spectrum and waveform.",
  } });
}

async function openBrowserAudio(context: OpenViewerContext): Promise<ViewerController> {
  const { container, file, reportProgress, reportPreview, signal } = context;
  const copy = copyFor(context.locale);
  let objectUrl: string | undefined;
  let root: HTMLElement | undefined;
  let audio: HTMLAudioElement | undefined;
  let visualizer: AudioVisualizer | undefined;
  let subtitles: MediaSubtitlesController | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    subtitles?.dispose();
    subtitles = undefined;
    visualizer?.dispose();
    visualizer = undefined;
    if (audio) {
      try { audio.pause(); } catch { /* Detached test media may not implement pause. */ }
      audio.removeAttribute("src");
      try { audio.load(); } catch { /* Detached test media may not implement load. */ }
    }
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
    root?.remove();
    root = undefined;
  };
  try {
    if (signal.aborted) throw abortError();
    reportProgress({ stage: "reading", message: copy.reading, loaded: 0, total: file.size });
    const inspection = await inspectBrowserAudioFile({ file, signal });
    if (!inspection) throw new ViewerError("invalid-file", copy.invalid);
    if (signal.aborted) throw abortError();
    reportProgress({ stage: "loading-media", message: copy.loading });
    const elements = createAudioViewerElements(file.name, inspection, copy.visualizer);
    root = elements.root;
    audio = elements.audio;
    container.append(root);
    // Attaching only registers listeners here; the AudioContext is built on the first
    // user-initiated play so open() never creates a graph or produces sound.
    visualizer = new AudioVisualizer(elements.visualizer);
    visualizer.attach({ kind: "media", element: audio });
    objectUrl = URL.createObjectURL(file);
    signal.addEventListener("abort", dispose, { once: true });
    audio.src = objectUrl;
    const loading = waitForAudioData(audio, signal);
    audio.load();
    await loading;
    if (signal.aborted) throw abortError();
    updateAudioMetadata(elements.meta, inspection, audio);
    subtitles = attachMediaSubtitles({
      file,
      relativePath: context.relativePath,
      workspace: context.workspace,
      locale: context.locale,
      signal,
      toolbarContainer: elements.header,
      overlayContainer: elements.content,
      mode: "audio",
      mediaElement: audio,
    });
    reportProgress({ stage: "ready", message: copy.ready });
    reportPreview?.({ outcome: "success", kind: "static" });
    return { dispose };
  } catch (error) {
    dispose();
    if (error instanceof ViewerError || (error instanceof DOMException && error.name === "AbortError")) throw error;
    if (error instanceof MediaLoadError) {
      const code = error.mediaCode === 4 ? "unsupported-environment" : error.mediaCode === 3 ? "invalid-file" : "open-failed";
      const message = code === "unsupported-environment" ? copy.unsupported : code === "invalid-file" ? copy.invalid : copy.failed;
      throw new ViewerError(code, message, { cause: error });
    }
    throw new ViewerError("open-failed", copy.failed, { cause: error });
  }
}

export const browserAudioViewer: FileViewerPlugin = { manifest: browserAudioManifest, open: openBrowserAudio };
export { browserAudioManifest } from "./manifest";

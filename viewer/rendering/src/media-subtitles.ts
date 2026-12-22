import {
  readBlob,
  selectMessages,
  type Locale,
  type WorkspaceReader,
} from "@anyfile/viewer-protocol";

import {
  findActiveCues,
  MAX_SUBTITLE_BYTES,
  parseSubtitleBytes,
  SUBTITLE_EXTENSIONS,
  type SubtitleDocument,
} from "./subtitles";

export interface WorkspaceSubtitleCandidate {
  readonly relativePath: string;
  readonly name: string;
  readonly label: string;
  readonly extension: string;
  readonly exactStem: boolean;
}

export interface DiscoverWorkspaceSubtitlesOptions {
  readonly fileName: string;
  readonly relativePath?: string;
  readonly workspace?: WorkspaceReader;
  readonly signal?: AbortSignal;
}

export interface AttachMediaSubtitlesOptions {
  readonly file: File;
  readonly relativePath?: string;
  readonly workspace?: WorkspaceReader;
  readonly locale: Locale;
  readonly signal: AbortSignal;
  readonly toolbarContainer: HTMLElement;
  readonly overlayContainer: HTMLElement;
  readonly mode: "video-native" | "video-stage" | "audio";
  readonly mediaElement?: HTMLMediaElement;
  readonly getCurrentTime?: () => number;
}

export interface MediaSubtitlesController {
  updateTime(seconds: number): void;
  dispose(): void;
  readonly ready: Promise<number>;
}

const MAX_DIR_SCAN_ENTRIES = 2000;
const MAX_MATCHED_TRACKS = 24;
const SUBTITLE_EXT_SET = new Set(SUBTITLE_EXTENSIONS);
const OVERLAY_STYLE_ID = "anyfile-media-subtitles-style";

function splitPath(relativePath: string | undefined, fileName: string): { dir: string; baseName: string } {
  const normalized = (relativePath ?? fileName).replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  if (slash < 0) return { dir: "", baseName: normalized || fileName };
  return { dir: normalized.slice(0, slash), baseName: normalized.slice(slash + 1) || fileName };
}

function splitNameExtension(name: string): { stem: string; extension: string } {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return { stem: name, extension: "" };
  return { stem: name.slice(0, dot), extension: name.slice(dot).toLowerCase() };
}

function buildTrackLabel(candidateName: string, mediaStemLower: string, extension: string): { label: string; exactStem: boolean } | null {
  const { stem } = splitNameExtension(candidateName);
  const stemLower = stem.toLowerCase();
  if (stemLower === mediaStemLower) {
    return { label: `${extension.slice(1).toUpperCase()} · ${candidateName}`, exactStem: true };
  }
  if (!stemLower.startsWith(mediaStemLower)) return null;
  const rest = stem.slice(mediaStemLower.length);
  if (rest.length < 2) return null;
  const sep = rest[0];
  if (sep !== "." && sep !== "_" && sep !== "-") return null;
  const tag = rest.slice(1).trim();
  if (!tag) return null;
  return { label: `${tag} (${extension.slice(1).toUpperCase()})`, exactStem: false };
}

export async function discoverWorkspaceSubtitles(
  options: DiscoverWorkspaceSubtitlesOptions,
): Promise<WorkspaceSubtitleCandidate[]> {
  const { workspace, fileName, relativePath, signal } = options;
  if (!workspace || signal?.aborted) return [];
  const { dir, baseName } = splitPath(relativePath, fileName);
  const { stem: mediaStem } = splitNameExtension(baseName);
  const mediaStemLower = mediaStem.toLowerCase();
  if (!mediaStemLower) return [];

  const matches: WorkspaceSubtitleCandidate[] = [];
  let scanned = 0;
  try {
    for await (const entry of workspace.list(dir, { signal })) {
      if (signal?.aborted) return [];
      scanned += 1;
      if (scanned > MAX_DIR_SCAN_ENTRIES) break;
      if (entry.kind !== "file") continue;
      const { extension } = splitNameExtension(entry.name);
      if (!SUBTITLE_EXT_SET.has(extension)) continue;
      const matched = buildTrackLabel(entry.name, mediaStemLower, extension);
      if (!matched) continue;
      matches.push({
        relativePath: entry.relativePath,
        name: entry.name,
        label: matched.label,
        extension,
        exactStem: matched.exactStem,
      });
      if (matches.length >= MAX_MATCHED_TRACKS) break;
    }
  } catch {
    return [];
  }

  matches.sort((a, b) => {
    if (a.exactStem !== b.exactStem) return a.exactStem ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  });
  return matches;
}

function copyFor(locale: Locale) {
  return selectMessages(locale, {
    en: {
      selectorLabel: "Subtitle track",
      off: "Subtitles: Off",
      loading: "Loading subtitles…",
      failed: "Subtitles unavailable",
    },
    "zh-CN": {
      selectorLabel: "字幕轨道",
      off: "字幕：关闭",
      loading: "正在加载字幕…",
      failed: "字幕加载失败",
    },
  });
}

function ensureOverlayStyles(host: HTMLElement) {
  const rootNode = host.getRootNode();
  const target = rootNode instanceof ShadowRoot ? rootNode : document.head;
  if (!target || target.querySelector(`#${OVERLAY_STYLE_ID}`)) return;
  const style = document.createElement("style");
  style.id = OVERLAY_STYLE_ID;
  style.textContent = `
    .anyfile-subtitle-select {
      max-width: 190px;
      min-width: 0;
      flex: none;
      border: 1px solid var(--viewer-border, #555);
      border-radius: 6px;
      padding: 3px 8px;
      background: var(--viewer-background, #18181b);
      color: var(--viewer-foreground, #fff);
      font: inherit;
      font-size: 12px;
      cursor: pointer;
    }
    .anyfile-subtitle-select:focus-visible {
      outline: 2px solid var(--viewer-accent, #2563eb);
      outline-offset: 2px;
    }
    .anyfile-subtitle-overlay {
      pointer-events: none;
      display: none;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      text-align: center;
      z-index: 3;
    }
    .anyfile-subtitle-overlay[data-active="true"] {
      display: flex;
    }
    .anyfile-subtitle-overlay--video-native {
      position: absolute;
      left: 5%;
      right: 5%;
      bottom: 56px;
    }
    .anyfile-subtitle-overlay--video-stage {
      position: absolute;
      left: 5%;
      right: 5%;
      bottom: 18px;
    }
    .anyfile-subtitle-overlay--audio {
      width: min(640px, 100%);
      min-height: 2.6em;
      justify-content: center;
    }
    .anyfile-subtitle-cue {
      display: inline-block;
      max-width: 100%;
      white-space: pre-line;
      word-break: break-word;
      line-height: 1.45;
      font-size: clamp(13px, 2vw, 18px);
      font-weight: 500;
      padding: 4px 12px;
      border-radius: 6px;
    }
    .anyfile-subtitle-overlay--video-native .anyfile-subtitle-cue,
    .anyfile-subtitle-overlay--video-stage .anyfile-subtitle-cue {
      background: rgba(0, 0, 0, 0.78);
      color: #fff;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
    }
    .anyfile-subtitle-overlay--audio .anyfile-subtitle-cue {
      background: color-mix(in srgb, var(--viewer-foreground, #111) 8%, transparent);
      color: var(--viewer-foreground, #111);
      border: 1px solid var(--viewer-border, #ddd);
      font-size: 14px;
    }
  `;
  target.append(style);
}

export function attachMediaSubtitles(options: AttachMediaSubtitlesOptions): MediaSubtitlesController {
  const {
    file,
    relativePath,
    workspace,
    locale,
    signal,
    toolbarContainer,
    overlayContainer,
    mode,
    mediaElement,
    getCurrentTime,
  } = options;
  const copy = copyFor(locale);
  const internalAbort = new AbortController();
  const cache = new Map<string, SubtitleDocument | null>();

  let disposed = false;
  let candidates: WorkspaceSubtitleCandidate[] = [];
  let activePath = "";
  let activeDoc: SubtitleDocument | null = null;
  let lastTime = 0;
  let lastRenderedKey = "";
  let selectEl: HTMLSelectElement | undefined;
  let overlayEl: HTMLDivElement | undefined;
  const cleanups: Array<() => void> = [];

  const renderAt = (seconds: number) => {
    lastTime = seconds;
    if (disposed || !overlayEl) return;
    if (!activeDoc || activeDoc.cues.length === 0) {
      if (lastRenderedKey !== "") {
        lastRenderedKey = "";
        overlayEl.replaceChildren();
        overlayEl.dataset.active = "false";
      }
      return;
    }
    const cues = findActiveCues(activeDoc.cues, seconds);
    const key = cues.map((c) => `${c.index}:${c.speaker ?? ""}:${c.text}`).join("\0");
    if (key === lastRenderedKey) return;
    lastRenderedKey = key;
    overlayEl.replaceChildren();
    if (cues.length === 0) {
      overlayEl.dataset.active = "false";
      return;
    }
    for (const cue of cues) {
      const line = document.createElement("div");
      line.className = "anyfile-subtitle-cue";
      line.textContent = cue.speaker ? `${cue.speaker}: ${cue.text}` : cue.text;
      overlayEl.append(line);
    }
    overlayEl.dataset.active = "true";
  };

  const loadTrack = async (trackPath: string): Promise<SubtitleDocument | null> => {
    if (!workspace || disposed || internalAbort.signal.aborted) return null;
    if (cache.has(trackPath)) return cache.get(trackPath) ?? null;
    try {
      const subFile = await workspace.open(trackPath, { signal: internalAbort.signal });
      if (!subFile || disposed || internalAbort.signal.aborted) return null;
      if (subFile.size > MAX_SUBTITLE_BYTES) {
        cache.set(trackPath, null);
        return null;
      }
      const bytes = await readBlob(subFile, internalAbort.signal);
      if (disposed || internalAbort.signal.aborted) return null;
      const doc = parseSubtitleBytes(bytes, subFile.name);
      cache.set(trackPath, doc);
      return doc;
    } catch {
      cache.set(trackPath, null);
      return null;
    }
  };

  const selectTrack = async (trackPath: string) => {
    activePath = trackPath;
    if (!trackPath) {
      activeDoc = null;
      renderAt(lastTime);
      return;
    }
    const doc = await loadTrack(trackPath);
    if (disposed || activePath !== trackPath) return;
    activeDoc = doc;
    const currentTime = mediaElement ? mediaElement.currentTime : (getCurrentTime?.() ?? lastTime);
    renderAt(currentTime);
  };

  const onParentAbort = () => dispose();
  signal.addEventListener("abort", onParentAbort, { once: true });
  cleanups.push(() => signal.removeEventListener("abort", onParentAbort));

  if (mediaElement) {
    const syncMediaTime = () => renderAt(mediaElement.currentTime || 0);
    mediaElement.addEventListener("timeupdate", syncMediaTime);
    mediaElement.addEventListener("seeked", syncMediaTime);
    mediaElement.addEventListener("loadedmetadata", syncMediaTime);
    cleanups.push(() => {
      mediaElement.removeEventListener("timeupdate", syncMediaTime);
      mediaElement.removeEventListener("seeked", syncMediaTime);
      mediaElement.removeEventListener("loadedmetadata", syncMediaTime);
    });
  }

  const ready = (async () => {
    if (!workspace || disposed || signal.aborted) return 0;
    candidates = await discoverWorkspaceSubtitles({
      fileName: file.name,
      relativePath,
      workspace,
      signal: internalAbort.signal,
    });
    if (disposed || signal.aborted || candidates.length === 0) return 0;

    // Load the first valid candidate before mounting UI so corrupt files don't show a broken track.
    let initialCandidate: WorkspaceSubtitleCandidate | undefined;
    let initialDoc: SubtitleDocument | null = null;
    for (const candidate of candidates) {
      const doc = await loadTrack(candidate.relativePath);
      if (disposed || signal.aborted) return 0;
      if (doc && doc.cues.length > 0) {
        initialCandidate = candidate;
        initialDoc = doc;
        break;
      }
    }
    if (!initialCandidate || !initialDoc) return 0;

    ensureOverlayStyles(overlayContainer);
    const select = document.createElement("select");
    select.className = "anyfile-subtitle-select";
    select.dataset.subtitleSelector = "true";
    select.setAttribute("aria-label", copy.selectorLabel);

    const offOpt = document.createElement("option");
    offOpt.value = "";
    offOpt.textContent = copy.off;
    select.append(offOpt);

    for (const candidate of candidates) {
      const opt = document.createElement("option");
      opt.value = candidate.relativePath;
      opt.textContent = candidate.label;
      select.append(opt);
    }

    select.value = initialCandidate.relativePath;
    const onChange = () => { void selectTrack(select.value); };
    select.addEventListener("change", onChange);
    cleanups.push(() => select.removeEventListener("change", onChange));
    toolbarContainer.append(select);
    selectEl = select;

    const overlay = document.createElement("div");
    overlay.className = `anyfile-subtitle-overlay anyfile-subtitle-overlay--${mode}`;
    overlay.dataset.subtitleOverlay = "true";
    overlay.setAttribute("aria-live", "polite");
    overlayContainer.append(overlay);
    overlayEl = overlay;

    activePath = initialCandidate.relativePath;
    activeDoc = initialDoc;
    const currentTime = mediaElement ? mediaElement.currentTime : (getCurrentTime?.() ?? lastTime);
    renderAt(currentTime);
    return candidates.length;
  })();

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    internalAbort.abort();
    for (const fn of cleanups) fn();
    cleanups.length = 0;
    selectEl?.remove();
    selectEl = undefined;
    overlayEl?.remove();
    overlayEl = undefined;
    activeDoc = null;
    cache.clear();
  };

  return {
    updateTime: renderAt,
    dispose,
    ready,
  };
}

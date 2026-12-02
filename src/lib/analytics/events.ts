import { viewerManifests } from "../../content/manifests";
import type { ViewerInteraction, ViewerPreviewResult } from "@anyfile/viewer-protocol";
import type { MagicFamily } from "./magic";

export const GA_ID = "G-289W10FK5X";
export const CONSENT_KEY = "anyfile-analytics-consent";
export const CONSENT_CHANGE_EVENT = "analytics-consent-change";
type Params = Record<string, string | number>;
type EventName = "page_view" | "workspace_enter" | "file_selected" | "file_picker_cancelled" | "open_started" | "viewer_initialized" | "open_result" | "video_playback" | "preview_error" | "animation_control";

declare global {
  interface Window {
    "ga-disable-G-289W10FK5X"?: boolean;
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const extensions = [...new Set(viewerManifests.flatMap((manifest) => manifest.formats.flatMap((format) => format.extensions)))].filter((extension) => extension !== "*").sort((a, b) => b.length - a.length);
const knownFileNames = new Set(viewerManifests.flatMap((manifest) => manifest.formats.flatMap((format) => format.fileNames ?? [])).map((name) => name.toLowerCase()));
const pluginIds = new Set(viewerManifests.map((manifest) => manifest.id));

const SAFE_RAW_EXTENSION = /^[a-z0-9]{1,12}$/;

/**
 * Extracts a privacy-safe format label from a file name:
 * 1. Known manifest file names (e.g. Dockerfile, .env) -> lowercased without leading dot
 * 2. Known manifest extensions (longest first, e.g. tar.gz, psb)
 * 3. Extensionless names or dotfiles (README, .hidden) -> "none"
 * 4. Unknown extensions matching ASCII alphanumeric <=12 chars with at least one letter -> raw extension
 * 5. Anything else (dates, numeric IDs, hyphenated tokens, non-ASCII) -> "unknown"
 */
export function formatFromName(fileName: string): string {
  const baseName = (fileName.split(/[\\/]/).pop() ?? "").toLowerCase();
  if (!baseName) return "none";
  if (knownFileNames.has(baseName)) return baseName.replace(/^\./, "");
  const matched = extensions.find((extension) => baseName.endsWith(extension));
  if (matched) return matched.slice(1);
  const lastDot = baseName.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === baseName.length - 1) return "none";
  const raw = baseName.slice(lastDot + 1);
  return SAFE_RAW_EXTENSION.test(raw) && /[a-z]/.test(raw) ? raw : "unknown";
}

export function formatFromUrl(value: string): string {
  try {
    const pathname = new URL(value).pathname;
    return formatFromName(decodeURIComponent(pathname));
  } catch {
    return "unknown";
  }
}

export function fileProperties(file: File) {
  return {
    format: formatFromName(file.name),
    size_bucket: file.size < 1024 ** 2 ? "under_1mb" : file.size < 10 * 1024 ** 2 ? "1_10mb" : file.size < 100 * 1024 ** 2 ? "10_100mb" : file.size < 1024 ** 3 ? "100mb_1gb" : "over_1gb",
  };
}

// Paths are application routes only; query strings, fragments and arbitrary paths never leave the device.
export function safePath(path: string): string {
  const match = /^\/(en|zh-CN)(?:\/(.*))?\/?$/.exec(path.split(/[?#]/)[0]);
  if (!match) return "/unknown";
  const route = (match[2] ?? "").replace(/\/$/, "");
  if (["", "view", "embed", "agent", "integrations", "about", "privacy", "contact", "formats", "categories", "plugins", "viewers"].includes(route)) return `/${match[1]}${route ? `/${route}` : ""}`;
  const [section, value, extra] = route.split("/");
  if (!extra && ((section === "formats" && extensions.includes(`.${value}`)) || (section === "plugins" && pluginIds.has(value)) || (section === "categories" && ["images-video", "360-cameras", "documents", "engineering", "code-data", "developer-artifacts", "ebooks", "graphic-design", "3d-models"].includes(value)) || (section === "viewers" && ["insta360", "gopro-max", "dji-osmo-360"].includes(value)))) return `/${match[1]}/${section}/${value}`;
  return `/${match[1]}/other`;
}

export function taskEntry(path: string): string {
  const route = safePath(path).replace(/^\/(en|zh-CN)\/?/, "");
  return !route ? "home" : route === "view" || route === "other" || route === "/unknown" ? "direct" : route.replaceAll("/", "_");
}

export function currentEntry(): string {
  const entry = new URLSearchParams(window.location.search).get("entry");
  if (entry) return taskEntry(entry);
  if (window.location.pathname.endsWith("/embed")) return "embed";
  return new URLSearchParams(window.location.hash.slice(1)).has("file") ? "public_url" : "direct";
}

let sessionConsent: boolean | undefined;

export function consentGranted(): boolean {
  try {
    const stored = localStorage.getItem(CONSENT_KEY);
    if (stored === "denied") return false;
    if (stored === "granted") return true;
    return sessionConsent ?? true;
  } catch {
    return sessionConsent ?? false;
  }
}

export function analyticsEnabled(): boolean {
  return process.env.NODE_ENV === "production" && typeof window !== "undefined" && ["anyfile.top", "www.anyfile.top"].includes(window.location.hostname);
}

export function updateAnalyticsConsent(granted: boolean) {
  window["ga-disable-G-289W10FK5X"] = !granted;
  window.gtag?.("consent", "update", { analytics_storage: granted ? "granted" : "denied" });
}

export function setAnalyticsConsent(granted: boolean): boolean {
  sessionConsent = granted;
  updateAnalyticsConsent(granted);
  window.dispatchEvent(new Event(CONSENT_CHANGE_EVENT));
  try {
    localStorage.setItem(CONSENT_KEY, granted ? "granted" : "denied");
    return true;
  } catch {
    return false;
  }
}

let initialized = false;
export function initializeAnalytics() {
  if (initialized || !analyticsEnabled() || !consentGranted()) return;
  initialized = true;
  window.dataLayer ??= [];
  // Google tag command queues require an Arguments object (the documented gtag snippet).
  // eslint-disable-next-line prefer-rest-params
  window.gtag = function () { window.dataLayer!.push(arguments); };
  window.gtag("consent", "default", { analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
  window.gtag("js", new Date());
  window.gtag("config", GA_ID, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false, page_location: window.location.origin + safePath(window.location.pathname), page_referrer: safeReferrer(document.referrer), page_title: safePath(window.location.pathname) });
}

export function safeReferrer(value: string): string {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol)) return "";
    return ["anyfile.top", "www.anyfile.top"].includes(url.hostname) ? url.origin + safePath(url.pathname) : url.origin;
  } catch { return ""; }
}

export function track(name: EventName, params: Params = {}) {
  if (!analyticsEnabled() || !consentGranted()) return;
  initializeAnalytics();
  const page = { page_location: window.location.origin + safePath(window.location.pathname), page_title: safePath(window.location.pathname), page_referrer: safeReferrer(document.referrer) };
  const allowed = ["task_entry", "file_source", "format", "size_bucket", "plugin", "outcome", "duration_ms", "preview_kind", "reason_code", "action"];
  const safe = Object.fromEntries(Object.entries(params).filter(([key]) => allowed.includes(key)));
  if (name === "page_view") window.gtag?.("set", page);
  window.gtag?.("event", name, { ...safe, ...page });
}

export type FileSource = "user" | "sample" | "remote";
export type HexFallbackReason =
  | "unsupported-format"
  | "probe-rejected"
  | `probe-rejected:${MagicFamily}`
  | "probe-error"
  | "workspace-required"
  | "user-selected";
export type StopReason = "superseded" | "pagehide";

export function trackRemoteOpenFailure(
  url: string,
  reasonCode: "invalid-url" | "resource-limit" | "fetch-failed",
  entry: string,
  startedAt: number,
  emit: typeof track = track,
) {
  const format = reasonCode === "invalid-url" ? "unknown" : formatFromUrl(url);
  const base = { format, file_source: "remote", task_entry: entry };
  emit("open_started", base);
  emit("open_result", {
    ...base,
    plugin: "unresolved",
    outcome: "failure",
    reason_code: reasonCode,
    duration_ms: Math.max(0, Math.round(performance.now() - startedAt)),
  });
}

export function createOpenAttempt(file: File, source: FileSource, entry: string, emit: typeof track = track) {
  // Do not send a result without its start if consent is granted halfway through an attempt.
  if (emit === track && (!analyticsEnabled() || !consentGranted())) emit = () => {};
  const started = performance.now();
  const base = { ...fileProperties(file), file_source: source, task_entry: entry };
  let plugin = "unresolved";
  let fallbackReason: HexFallbackReason | undefined;
  let ended = false;
  let previewSucceeded = false;
  let initialized = false;
  let initializedAt = started;
  let stopped = false;
  let played = false;
  let failedAfterPreview = false;
  const interactions = new Set<string>();
  emit("open_started", base);
  function finish(outcome: string, details: Params = {}, endedAt = performance.now()) {
    if (ended || stopped) return;
    ended = true;
    previewSucceeded = outcome === "success";
    emit("open_result", { ...base, plugin, outcome, duration_ms: Math.max(0, Math.round(endedAt - started)), ...details });
  }
  return {
    selectPlugin(id: string, reason?: HexFallbackReason) {
      plugin = pluginIds.has(id) ? id : "unknown";
      fallbackReason = plugin === "hex-viewer" ? reason : undefined;
    },
    initialized() {
      if (stopped || initialized) return;
      initialized = true;
      initializedAt = performance.now();
      emit("viewer_initialized", { ...base, plugin, duration_ms: Math.max(0, Math.round(initializedAt - started)) });
      if (plugin === "hex-viewer") {
        finish("fallback", { preview_kind: "hex", ...(fallbackReason ? { reason_code: fallbackReason } : {}) }, initializedAt);
      }
    },
    report(result: ViewerPreviewResult) {
      if (stopped) return;
      if (result.outcome === "failure") {
        if (!ended) finish("failure", { reason_code: result.reason });
        else if (previewSucceeded && !failedAfterPreview) {
          failedAfterPreview = true;
          emit("preview_error", { ...base, plugin, reason_code: result.reason });
        }
      } else if (result.kind === "video_playback") {
        if (previewSucceeded && !played) { played = true; emit("video_playback", { ...base, plugin }); }
      } else {
        finish(plugin === "hex-viewer" ? "fallback" : "success", {
          preview_kind: result.kind,
          ...(plugin === "hex-viewer" && fallbackReason ? { reason_code: fallbackReason } : {}),
        });
      }
    },
    interact(interaction: ViewerInteraction) {
      if (stopped || !previewSucceeded || failedAfterPreview || interaction.kind !== "animation_control") return;
      if (!["play", "pause", "previous_frame", "next_frame", "speed_change"].includes(interaction.action) || interactions.has(interaction.action)) return;
      interactions.add(interaction.action);
      emit("animation_control", { ...base, plugin, action: interaction.action });
    },
    fail(reason: string) { finish("failure", { reason_code: reason }); },
    stop(reason: StopReason = "superseded") {
      if (initialized) {
        finish("unmeasured", { reason_code: "no-preview-signal" }, initializedAt);
      } else {
        finish("cancelled", { reason_code: reason });
      }
      stopped = true;
    },
  };
}
export type OpenAttempt = ReturnType<typeof createOpenAttempt>;

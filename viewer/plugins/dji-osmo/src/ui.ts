import { selectMessages, type Locale } from "@anyfile/viewer-protocol";

import type { DjiOsmoInspection } from "./inspection";
import type { DjiOsmoVideoInspection } from "./video-inspection";

export interface DjiOsmoViewerElements {
  readonly root: HTMLDivElement;
  readonly viewport: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  readonly reset: HTMLButtonElement;
  readonly play?: HTMLButtonElement;
  readonly seek?: HTMLInputElement;
  readonly volume?: HTMLInputElement;
  readonly time?: HTMLOutputElement;
  readonly status: HTMLSpanElement;
}

export function djiOsmoUiCopy(locale: Locale) {
  return selectMessages(locale, {
    en: { tools: "DJI Osmo panorama tools", canvas: "360 degree panorama. Drag to look around, scroll to zoom, or use the arrow keys.", photo: "equirectangular photo", video: "dual-fisheye video", ready: "Ready", reset: "Reset view", play: "Play", pause: "Pause", replay: "Replay", seek: "Seek", volume: "Volume", playbackFailed: "Playback stopped because this browser could not continue decoding the video.", degradedTitle: "This browser cannot decode HEVC video", degradedDetail: "Showing the file details and cover thumbnail instead of the 360° video.", degradedDevice: "Device", degradedLens: "Lens resolution", degradedCodec: "Video codec", degradedContainer: "Container", degradedAudio: "Audio", degradedNoAudio: "No audio track", degradedPerLens: "per lens", degradedChannels: "channels", degradedCover: "Cover thumbnail" },
    "zh-CN": { tools: "DJI Osmo 全景工具", canvas: "360 度全景。拖动环视、滚轮缩放，或使用方向键。", photo: "等距柱状全景照片", video: "双鱼眼全景视频", ready: "已就绪", reset: "重置视角", play: "播放", pause: "暂停", replay: "重播", seek: "定位", volume: "音量", playbackFailed: "浏览器无法继续解码，播放已停止。", degradedTitle: "当前浏览器无法解码 HEVC 视频", degradedDetail: "已改为显示文件信息与封面缩略图，无法播放 360° 视频。", degradedDevice: "设备", degradedLens: "镜头分辨率", degradedCodec: "视频编码", degradedContainer: "容器", degradedAudio: "音频", degradedNoAudio: "无音频轨", degradedPerLens: "每镜头", degradedChannels: "声道", degradedCover: "封面缩略图" },
  });
}

const styles = `
  .anyfile-dji-osmo-viewer { box-sizing:border-box; display:flex; height:100%; min-height:0; width:100%; flex-direction:column; overflow:hidden; background:#000; color:#fff; font-family:var(--viewer-font-family,system-ui,sans-serif); }
  .anyfile-dji-osmo-viewer__toolbar { display:flex; min-height:48px; min-width:0; flex:none; align-items:center; gap:12px; overflow-x:auto; padding:8px 12px; border-bottom:1px solid color-mix(in srgb,var(--viewer-border,#ddd) 50%,transparent); background:color-mix(in srgb,var(--viewer-background,#fff) 92%,#000); color:var(--viewer-foreground,#111); font-size:13px; }
  .anyfile-dji-osmo-viewer__identity { min-width:100px; margin-right:auto; overflow:hidden; }
  .anyfile-dji-osmo-viewer__name { display:block; max-width:360px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .anyfile-dji-osmo-viewer__meta { display:block; margin-top:2px; color:color-mix(in srgb,currentColor 62%,transparent); font-size:11px; white-space:nowrap; }
  .anyfile-dji-osmo-viewer button { height:32px; border:1px solid var(--viewer-border,#aaa); border-radius:7px; background:var(--viewer-background,#fff); color:var(--viewer-foreground,#111); padding:0 10px; font:inherit; white-space:nowrap; }
  .anyfile-dji-osmo-viewer button:focus-visible, .anyfile-dji-osmo-viewer input:focus-visible, .anyfile-dji-osmo-viewer__viewport:focus-visible { outline:2px solid var(--viewer-accent,#60a5fa); outline-offset:2px; }
  .anyfile-dji-osmo-viewer__viewport { position:relative; min-height:0; flex:1; overflow:hidden; touch-action:none; cursor:grab; user-select:none; }
  .anyfile-dji-osmo-viewer__viewport[data-dragging=true] { cursor:grabbing; }
  .anyfile-dji-osmo-viewer__canvas { display:block; width:100%; height:100%; }
  .anyfile-dji-osmo-viewer__controls { display:flex; min-height:48px; flex:none; align-items:center; gap:10px; padding:8px 12px; border-top:1px solid #333; background:#111; }
  .anyfile-dji-osmo-viewer__seek { min-width:80px; flex:1; }
  .anyfile-dji-osmo-viewer__volume { width:96px; }
  .anyfile-dji-osmo-viewer__time { min-width:92px; color:#ddd; font-size:12px; text-align:center; font-variant-numeric:tabular-nums; }
  .anyfile-dji-osmo-viewer__status { min-width:0; overflow:hidden; color:#ddd; font-size:12px; text-overflow:ellipsis; white-space:nowrap; }
  .anyfile-dji-osmo-viewer__error { display:grid; height:100%; place-items:center; padding:24px; color:#fff; text-align:center; }
  .anyfile-dji-osmo-viewer__degraded { box-sizing:border-box; display:flex; cursor:auto; flex-direction:column; gap:16px; padding:24px; background:var(--viewer-background,#fff); color:var(--viewer-foreground,#111); user-select:text; }
  .anyfile-dji-osmo-viewer__degraded h2 { margin:0; font-size:16px; }
  .anyfile-dji-osmo-viewer__degraded p { margin:0; color:var(--viewer-muted,color-mix(in srgb,currentColor 62%,transparent)); font-size:13px; }
  .anyfile-dji-osmo-viewer__degraded-body { display:flex; flex-wrap:wrap; align-items:flex-start; gap:20px; min-height:0; }
  .anyfile-dji-osmo-viewer__degraded-cover { max-height:320px; max-width:100%; border:1px solid var(--viewer-border,#ddd); border-radius:8px; }
  .anyfile-dji-osmo-viewer__degraded dl { display:grid; grid-template-columns:max-content auto; gap:4px 12px; margin:0; font-size:13px; }
  .anyfile-dji-osmo-viewer__degraded dt { color:var(--viewer-muted,color-mix(in srgb,currentColor 62%,transparent)); }
  .anyfile-dji-osmo-viewer__degraded dd { margin:0; }
  @media (max-width:640px), (max-height:420px) { .anyfile-dji-osmo-viewer__toolbar, .anyfile-dji-osmo-viewer__controls { min-height:40px; padding:4px 8px; } .anyfile-dji-osmo-viewer__meta, .anyfile-dji-osmo-viewer__status, .anyfile-dji-osmo-viewer__volume { display:none; } .anyfile-dji-osmo-viewer__time { min-width:76px; } }
`;

export function createDjiOsmoViewerElements(fileName: string, inspection: DjiOsmoInspection, locale: Locale): DjiOsmoViewerElements {
  const copy = djiOsmoUiCopy(locale);
  const root = document.createElement("div");
  root.className = "anyfile-dji-osmo-viewer";
  const style = document.createElement("style");
  style.textContent = styles;
  const toolbar = document.createElement("div");
  toolbar.className = "anyfile-dji-osmo-viewer__toolbar";
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", copy.tools);
  const identity = document.createElement("div");
  identity.className = "anyfile-dji-osmo-viewer__identity";
  const name = document.createElement("strong");
  name.className = "anyfile-dji-osmo-viewer__name";
  name.textContent = fileName;
  name.title = fileName;
  const metadata = document.createElement("span");
  metadata.className = "anyfile-dji-osmo-viewer__meta";
  metadata.textContent = `${inspection.device} · ${inspection.width} × ${inspection.height} · ${inspection.kind === "photo" ? copy.photo : copy.video}`;
  identity.append(name, metadata);
  const status = document.createElement("span");
  status.className = "anyfile-dji-osmo-viewer__status";
  status.setAttribute("role", "status");
  status.textContent = copy.ready;
  const reset = document.createElement("button");
  reset.type = "button";
  reset.textContent = copy.reset;
  reset.setAttribute("aria-label", copy.reset);
  toolbar.append(identity, status, reset);
  const viewport = document.createElement("div");
  viewport.className = "anyfile-dji-osmo-viewer__viewport";
  viewport.tabIndex = 0;
  viewport.setAttribute("aria-label", copy.canvas);
  const canvas = document.createElement("canvas");
  canvas.className = "anyfile-dji-osmo-viewer__canvas";
  viewport.append(canvas);
  root.append(style, toolbar, viewport);
  if (inspection.kind === "photo") return { root, viewport, canvas, reset, status };
  const controls = document.createElement("div");
  controls.className = "anyfile-dji-osmo-viewer__controls";
  const play = document.createElement("button");
  play.type = "button";
  play.textContent = copy.play;
  play.setAttribute("aria-label", copy.play);
  const seek = document.createElement("input");
  seek.className = "anyfile-dji-osmo-viewer__seek";
  seek.type = "range";
  seek.min = "0";
  seek.max = "0";
  seek.step = "0.01";
  seek.value = "0";
  seek.setAttribute("aria-label", copy.seek);
  const time = document.createElement("output");
  time.className = "anyfile-dji-osmo-viewer__time";
  time.textContent = "0:00 / 0:00";
  const volume = document.createElement("input");
  volume.className = "anyfile-dji-osmo-viewer__volume";
  volume.type = "range";
  volume.min = "0";
  volume.max = "1";
  volume.step = "0.05";
  volume.value = "1";
  volume.setAttribute("aria-label", copy.volume);
  controls.append(play, seek, time, volume);
  root.append(controls);
  return { root, viewport, canvas, reset, status, play, seek, volume, time };
}

export function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function showFatalError(elements: DjiOsmoViewerElements, message: string) {
  elements.reset.disabled = true;
  const alert = document.createElement("div");
  alert.className = "anyfile-dji-osmo-viewer__error";
  alert.setAttribute("role", "alert");
  alert.textContent = message;
  elements.viewport.replaceChildren(alert);
}

function videoCodecLabel(codec: DjiOsmoVideoInspection["videoCodec"]) {
  return codec === "hevc" ? "HEVC / H.265" : "AVC / H.264";
}

function audioSummary(inspection: DjiOsmoVideoInspection, locale: Locale) {
  const copy = djiOsmoUiCopy(locale);
  const track = inspection.media.audioTracks[0];
  if (!track) return copy.degradedNoAudio;
  const channels = track.channels ? ` · ${track.channels} ${copy.degradedChannels}` : "";
  const sampleRate = track.sampleRate ? ` · ${track.sampleRate / 1000} kHz` : "";
  return `${track.codec}${channels}${sampleRate}`;
}

/**
 * Degraded view shown when the browser cannot decode the HEVC lens tracks:
 * the parsed file details plus the DJI `covr` cover thumbnail (when present).
 */
export function showDegradedVideoPreview(
  elements: DjiOsmoViewerElements,
  inspection: DjiOsmoVideoInspection,
  locale: Locale,
  cover?: ImageBitmap,
) {
  const copy = djiOsmoUiCopy(locale);
  const panel = document.createElement("div");
  panel.className = "anyfile-dji-osmo-viewer__degraded";
  panel.setAttribute("role", "note");
  const title = document.createElement("h2");
  title.textContent = copy.degradedTitle;
  const detail = document.createElement("p");
  detail.textContent = copy.degradedDetail;
  const body = document.createElement("div");
  body.className = "anyfile-dji-osmo-viewer__degraded-body";
  if (cover) {
    const canvas = document.createElement("canvas");
    canvas.className = "anyfile-dji-osmo-viewer__degraded-cover";
    canvas.width = cover.width;
    canvas.height = cover.height;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", copy.degradedCover);
    canvas.getContext("2d")?.drawImage(cover, 0, 0);
    body.append(canvas);
  }
  const list = document.createElement("dl");
  const addRow = (label: string, value: string) => {
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    description.textContent = value;
    list.append(term, description);
  };
  addRow(copy.degradedDevice, inspection.device);
  addRow(copy.degradedLens, `${inspection.width} × ${inspection.height} ${copy.degradedPerLens}`);
  addRow(copy.degradedCodec, videoCodecLabel(inspection.videoCodec));
  addRow(copy.degradedContainer, inspection.media.container);
  addRow(copy.degradedAudio, audioSummary(inspection, locale));
  body.append(list);
  panel.append(title, detail, body);
  elements.viewport.replaceChildren(panel);
  elements.reset.disabled = true;
  elements.play?.parentElement?.remove();
  elements.status.textContent = copy.degradedTitle;
}

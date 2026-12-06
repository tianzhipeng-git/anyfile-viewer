import type { GpuTextureCopy } from "./messages";
import {
  CUBEMAP_FACE_LABELS,
  type GpuChannelMode,
  type GpuTextureInfo,
} from "./types";

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function createGpuTextureUi(copy: GpuTextureCopy) {
  const root = el("div", "anyfile-gpu-tex");
  const style = el("style");
  style.textContent = `
    .anyfile-gpu-tex { display:flex; flex-direction:column; height:100%; min-height:0; width:100%; overflow:hidden; color:var(--viewer-foreground,#e5e7eb); background:var(--viewer-background,#111318); font-family:var(--viewer-font-family,system-ui,sans-serif); font-size:13px; }
    .anyfile-gpu-tex .gt-toolbar { display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px; padding:8px 10px; flex:none; max-height:40%; overflow:auto; border-bottom:1px solid var(--viewer-border,rgba(128,128,128,.25)); background:var(--viewer-surface,rgba(128,128,128,.06)); }
    .anyfile-gpu-tex .gt-group { display:inline-flex; align-items:center; gap:4px; }
    .anyfile-gpu-tex button, .anyfile-gpu-tex select { font:inherit; color:inherit; background:var(--viewer-background,#181b22); border:1px solid var(--viewer-border,rgba(128,128,128,.35)); border-radius:4px; padding:3px 8px; cursor:pointer; }
    .anyfile-gpu-tex button:disabled, .anyfile-gpu-tex select:disabled { opacity:.45; cursor:default; }
    .anyfile-gpu-tex label { display:inline-flex; align-items:center; gap:4px; white-space:nowrap; }
    .anyfile-gpu-tex input[type="range"] { width:84px; accent-color:var(--viewer-accent,#2563eb); }
    .anyfile-gpu-tex output, .anyfile-gpu-tex .gt-zoom { min-width:4.5ch; text-align:right; font-variant-numeric:tabular-nums; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; }
    .anyfile-gpu-tex :focus-visible { outline:2px solid var(--viewer-accent,#2563eb); outline-offset:2px; }
    .anyfile-gpu-tex .gt-stage { flex:1; min-height:0; min-width:0; position:relative; overflow:hidden; background:#0b0c10; }
    .anyfile-gpu-tex .gt-viewport { position:absolute; inset:0; overflow:hidden; touch-action:none; cursor:grab; }
    .anyfile-gpu-tex .gt-viewport[data-dragging="true"] { cursor:grabbing; }
    .anyfile-gpu-tex canvas { display:block; width:100%; height:100%; }
    .anyfile-gpu-tex .gt-meta-only { position:absolute; inset:0; overflow:auto; padding:24px; display:flex; flex-direction:column; gap:12px; max-width:640px; margin:0 auto; }
    .anyfile-gpu-tex .gt-meta-only h2 { margin:0; font-size:16px; }
    .anyfile-gpu-tex .gt-meta-only p { margin:0; opacity:.8; line-height:1.5; }
    .anyfile-gpu-tex .gt-footer { flex:none; border-top:1px solid var(--viewer-border,rgba(128,128,128,.25)); }
    .anyfile-gpu-tex .gt-status { padding:4px 10px; font-size:12px; font-variant-numeric:tabular-nums; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; opacity:.9; }
    .anyfile-gpu-tex details { max-height:28vh; overflow:auto; padding:4px 10px 8px; border-top:1px solid var(--viewer-border,rgba(128,128,128,.16)); }
    .anyfile-gpu-tex summary { cursor:pointer; font-weight:500; padding:2px 0; }
    .anyfile-gpu-tex dl { display:grid; grid-template-columns:minmax(130px,auto) 1fr; gap:4px 14px; margin:6px 0 0; font-size:12px; }
    .anyfile-gpu-tex dt { opacity:.7; }
    .anyfile-gpu-tex dd { margin:0; overflow-wrap:anywhere; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; }
    .anyfile-gpu-tex [hidden] { display:none !important; }
  `;

  const toolbar = el("div", "gt-toolbar");
  const makeBtn = (parent: HTMLElement, text: string) => {
    const b = el("button");
    b.type = "button";
    b.textContent = text;
    parent.append(b);
    return b;
  };

  // Mipmap selector
  const mipLabel = el("label");
  mipLabel.append(document.createTextNode(copy.mipLabel));
  const mipSelect = el("select");
  mipLabel.append(mipSelect);
  toolbar.append(mipLabel);

  // Cubemap face / cross selector
  const faceLabel = el("label");
  faceLabel.append(document.createTextNode(copy.faceLabel));
  const faceSelect = el("select");
  faceLabel.append(faceSelect);
  faceLabel.hidden = true;
  toolbar.append(faceLabel);

  // Array layer selector
  const layerLabel = el("label");
  layerLabel.append(document.createTextNode(copy.layerLabel));
  const layerSelect = el("select");
  layerLabel.append(layerSelect);
  layerLabel.hidden = true;
  toolbar.append(layerLabel);

  // 3D depth slice selector
  const depthLabel = el("label");
  depthLabel.append(document.createTextNode(copy.depthLabel));
  const depthSelect = el("select");
  depthLabel.append(depthSelect);
  depthLabel.hidden = true;
  toolbar.append(depthLabel);

  // Channel inspection selector
  const channelLabel = el("label");
  channelLabel.append(document.createTextNode(copy.channelLabel));
  const channelSelect = el("select");
  const channels: ReadonlyArray<readonly [GpuChannelMode, string]> = [
    ["rgba", copy.channelRgba],
    ["rgb", copy.channelRgb],
    ["r", copy.channelR],
    ["g", copy.channelG],
    ["b", copy.channelB],
    ["a", copy.channelA],
    ["normal", copy.channelNormal],
  ];
  for (const [val, label] of channels) {
    const opt = el("option");
    opt.value = val;
    opt.textContent = label;
    channelSelect.append(opt);
  }
  channelLabel.append(channelSelect);
  toolbar.append(channelLabel);

  // HDR exposure slider
  const exposureLabel = el("label");
  exposureLabel.append(document.createTextNode(copy.exposureLabel));
  const exposureInput = el("input");
  exposureInput.type = "range";
  exposureInput.min = "-6";
  exposureInput.max = "6";
  exposureInput.step = "0.25";
  exposureInput.value = "0";
  const exposureOutput = el("output");
  exposureOutput.textContent = "+0.0";
  exposureLabel.append(exposureInput, exposureOutput);
  exposureLabel.hidden = true;
  toolbar.append(exposureLabel);

  // Zoom & rotation controls
  const navGroup = el("div", "gt-group");
  const zoomOut = makeBtn(navGroup, copy.zoomOutLabel);
  const zoomValue = el("output", "gt-zoom");
  zoomValue.textContent = "100%";
  const zoomIn = makeBtn(navGroup, copy.zoomInLabel);
  const fit = makeBtn(navGroup, copy.fitLabel);
  const actual = makeBtn(navGroup, copy.actualSizeLabel);
  const rotateLeft = makeBtn(navGroup, "↺");
  rotateLeft.title = "Rotate -90°";
  const rotateRight = makeBtn(navGroup, "↻");
  rotateRight.title = "Rotate +90°";
  navGroup.append(zoomOut, zoomValue, zoomIn, fit, actual, rotateLeft, rotateRight);
  toolbar.append(navGroup);

  // Stage
  const stage = el("div", "gt-stage");
  const viewport = el("div", "gt-viewport");
  const canvas = el("canvas");
  viewport.append(canvas);

  const metaOnlyPane = el("div", "gt-meta-only");
  metaOnlyPane.hidden = true;

  stage.append(viewport, metaOnlyPane);

  // Footer: hover pixel readout + metadata details
  const footer = el("div", "gt-footer");
  const status = el("div", "gt-status");
  status.textContent = copy.hoverPrompt;

  const details = el("details");
  const summary = el("summary");
  summary.textContent = copy.metadataTitle;
  const metadataList = el("dl");
  details.append(summary, metadataList);

  footer.append(status, details);
  root.append(style, toolbar, stage, footer);

  function populateFromInfo(info: GpuTextureInfo): void {
    // Mips
    mipSelect.replaceChildren();
    for (const mip of info.mipLevels) {
      const opt = el("option");
      opt.value = String(mip.level);
      opt.textContent = `${mip.level} (${mip.width}×${mip.height})`;
      mipSelect.append(opt);
    }
    mipLabel.hidden = info.mipCount <= 1;

    // Faces
    faceSelect.replaceChildren();
    if (info.isCubemap && info.faceCount > 1) {
      if (info.faceCount === 6) {
        const crossOpt = el("option");
        crossOpt.value = "cross";
        crossOpt.textContent = copy.crossView;
        faceSelect.append(crossOpt);
      }
      for (let i = 0; i < info.faceCount; i += 1) {
        const opt = el("option");
        opt.value = String(i);
        opt.textContent = CUBEMAP_FACE_LABELS[i] ?? `Face ${i}`;
        faceSelect.append(opt);
      }
      faceSelect.value = "0";
      faceLabel.hidden = false;
    } else {
      faceLabel.hidden = true;
    }

    // Layers
    layerSelect.replaceChildren();
    if (info.layerCount > 1) {
      for (let i = 0; i < info.layerCount; i += 1) {
        const opt = el("option");
        opt.value = String(i);
        opt.textContent = String(i);
        layerSelect.append(opt);
      }
      layerLabel.hidden = false;
    } else {
      layerLabel.hidden = true;
    }

    // Depth
    updateDepthSelector(info.mipLevels[0]?.depth ?? 1);

    // HDR exposure
    exposureLabel.hidden = !info.format.isHdr;

    // Metadata list
    const colorSpace = info.format.isHdr
      ? copy.hdrLinear
      : info.format.isSrgb
        ? copy.srgb
        : copy.linear;

    const rows: Array<[string, string]> = [
      [copy.containerField, info.containerLabel],
      [copy.formatField, `${info.format.label} (${info.rawFormatCode})`],
      [
        copy.dimensionsField,
        info.isVolume
          ? `${info.width} × ${info.height} × ${info.depth}`
          : `${info.width} × ${info.height}`,
      ],
      [copy.mipmapsField, String(info.mipCount)],
      [copy.colorSpaceField, colorSpace],
      [copy.fileSizeField, formatBytes(info.fileSize)],
    ];
    if (info.isCubemap) {
      rows.push([copy.facesField, String(info.faceCount)]);
    }
    if (info.layerCount > 1) {
      rows.push([copy.layersField, String(info.layerCount)]);
    }
    if (info.supercompression !== "none") {
      rows.push([copy.supercompressionField, info.supercompression.toUpperCase()]);
    }
    for (const kv of info.metadata) {
      rows.push([kv.key, kv.value]);
    }

    metadataList.replaceChildren();
    for (const [k, v] of rows) {
      const dt = el("dt");
      const dd = el("dd");
      dt.textContent = k;
      dd.textContent = v;
      metadataList.append(dt, dd);
    }

    if (!info.decodable) {
      viewport.hidden = true;
      toolbar.hidden = true;
      metaOnlyPane.hidden = false;
      metaOnlyPane.replaceChildren();
      const h2 = el("h2");
      h2.textContent = copy.metadataOnlyTitle;
      const p = el("p");
      p.textContent = info.unsupportedReason ?? copy.metadataOnlyNote;
      const dl = metadataList.cloneNode(true);
      metaOnlyPane.append(h2, p, dl);
      details.open = false;
      status.textContent = `${info.containerLabel} · ${info.format.label} · ${info.width}×${info.height}`;
    }
  }

  function updateDepthSelector(depthCount: number): void {
    depthSelect.replaceChildren();
    if (depthCount > 1) {
      for (let i = 0; i < depthCount; i += 1) {
        const opt = el("option");
        opt.value = String(i);
        opt.textContent = `${i + 1} / ${depthCount}`;
        depthSelect.append(opt);
      }
      depthLabel.hidden = false;
    } else {
      depthLabel.hidden = true;
    }
  }

  return {
    root,
    toolbar,
    viewport,
    canvas,
    mipSelect,
    faceSelect,
    layerSelect,
    depthSelect,
    channelSelect,
    exposureInput,
    exposureOutput,
    zoomOut,
    zoomIn,
    fit,
    actual,
    rotateLeft,
    rotateRight,
    zoomValue,
    status,
    populateFromInfo,
    updateDepthSelector,
  };
}

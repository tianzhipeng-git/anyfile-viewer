import type { MedicalVolumeCopy } from "./messages";
import type { VolumeData, VolumePlane } from "./types";

export type LayoutMode = "mpr" | VolumePlane;

export interface SlicePaneUi {
  readonly plane: VolumePlane;
  readonly container: HTMLDivElement;
  readonly headerLabel: HTMLSpanElement;
  readonly sliceBadge: HTMLSpanElement;
  readonly stage: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  readonly slider: HTMLInputElement;
}

export interface MedicalVolumeUi {
  readonly root: HTMLDivElement;
  readonly layoutSelect: HTMLSelectElement;
  readonly presetSelect: HTMLSelectElement;
  readonly centerInput: HTMLInputElement;
  readonly widthInput: HTMLInputElement;
  readonly colormapSelect: HTMLSelectElement;
  readonly timeGroup: HTMLLabelElement;
  readonly timeSlider: HTMLInputElement;
  readonly timeValue: HTMLSpanElement;
  readonly crosshairBtn: HTMLButtonElement;
  readonly metadataBtn: HTMLButtonElement;
  readonly resetBtn: HTMLButtonElement;
  readonly grid: HTMLDivElement;
  readonly panes: Readonly<Record<VolumePlane, SlicePaneUi>>;
  readonly metadataDrawer: HTMLElement;
  readonly statusReadout: HTMLSpanElement;
}

const STYLE_TEXT = `
.af-mvol {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 360px;
  background: var(--viewer-bg, #0f1217);
  color: var(--viewer-fg, #e6edf3);
  font-family: system-ui, -apple-system, sans-serif;
  font-size: 12px;
  overflow: hidden;
  user-select: none;
}
.af-mvol-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  background: rgba(24, 28, 36, 0.96);
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}
.af-mvol-field {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #b8c2cc;
}
.af-mvol-select,
.af-mvol-num,
.af-mvol-btn {
  background: rgba(255, 255, 255, 0.08);
  color: #f0f4f8;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 4px;
  padding: 3px 6px;
  font-size: 12px;
}
.af-mvol-num {
  width: 68px;
  font-variant-numeric: tabular-nums;
}
.af-mvol-btn {
  cursor: pointer;
}
.af-mvol-btn[aria-pressed="true"] {
  background: rgba(56, 139, 253, 0.35);
  border-color: rgba(88, 166, 255, 0.7);
}
.af-mvol-body {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.af-mvol-grid {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  padding: 6px;
  background: #0b0e12;
}
.af-mvol-grid[data-layout="single"] {
  grid-template-columns: 1fr;
}
@media (max-width: 720px) {
  .af-mvol-grid:not([data-layout="single"]) {
    grid-template-columns: 1fr;
    overflow-y: auto;
  }
}
.af-mvol-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: #12161d;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 6px;
  overflow: hidden;
}
.af-mvol-pane[hidden] {
  display: none;
}
.af-mvol-pane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 8px;
  background: rgba(255, 255, 255, 0.04);
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  font-weight: 600;
}
.af-mvol-pane[data-plane="axial"] .af-mvol-pane-title { color: #58a6ff; }
.af-mvol-pane[data-plane="coronal"] .af-mvol-pane-title { color: #3fb950; }
.af-mvol-pane[data-plane="sagittal"] .af-mvol-pane-title { color: #d29922; }
.af-mvol-stage {
  position: relative;
  flex: 1;
  min-height: 140px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #05070a;
  overflow: hidden;
  cursor: crosshair;
}
.af-mvol-canvas {
  max-width: 100%;
  max-height: 100%;
  display: block;
}
.af-mvol-pane-foot {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  background: rgba(255, 255, 255, 0.03);
}
.af-mvol-slider {
  flex: 1;
  accent-color: #58a6ff;
}
.af-mvol-meta {
  width: 260px;
  max-width: 40vw;
  overflow-y: auto;
  padding: 10px;
  background: #151a22;
  border-left: 1px solid rgba(255, 255, 255, 0.1);
}
.af-mvol-meta[hidden] {
  display: none;
}
.af-mvol-meta dl {
  margin: 0;
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 6px 10px;
}
.af-mvol-meta dt {
  color: #8b949e;
  font-weight: 600;
}
.af-mvol-meta dd {
  margin: 0;
  color: #e6edf3;
  word-break: break-word;
  font-variant-numeric: tabular-nums;
}
.af-mvol-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 5px 10px;
  background: rgba(24, 28, 36, 0.96);
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  color: #b8c2cc;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
`;

function addOptions(
  select: HTMLSelectElement,
  items: readonly (readonly [string, string])[],
): void {
  for (const [value, label] of items) {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = label;
    select.append(opt);
  }
}

function createSlicePane(plane: VolumePlane, title: string, maxIndex: number): SlicePaneUi {
  const container = document.createElement("div");
  container.className = "af-mvol-pane";
  container.dataset.plane = plane;

  const head = document.createElement("div");
  head.className = "af-mvol-pane-head";

  const headerLabel = document.createElement("span");
  headerLabel.className = "af-mvol-pane-title";
  headerLabel.textContent = title;

  const sliceBadge = document.createElement("span");
  sliceBadge.textContent = `1 / ${maxIndex + 1}`;
  head.append(headerLabel, sliceBadge);

  const stage = document.createElement("div");
  stage.className = "af-mvol-stage";
  const canvas = document.createElement("canvas");
  canvas.className = "af-mvol-canvas";
  stage.append(canvas);

  const foot = document.createElement("div");
  foot.className = "af-mvol-pane-foot";
  const slider = document.createElement("input");
  slider.className = "af-mvol-slider";
  slider.type = "range";
  slider.min = "0";
  slider.max = String(Math.max(0, maxIndex));
  slider.step = "1";
  slider.value = String(Math.floor(maxIndex / 2));
  slider.setAttribute("aria-label", title);
  foot.append(slider);

  container.append(head, stage, foot);
  return { plane, container, headerLabel, sliceBadge, stage, canvas, slider };
}

export function createMedicalVolumeUi(
  volume: VolumeData,
  copy: MedicalVolumeCopy,
): MedicalVolumeUi {
  const root = document.createElement("div");
  root.className = "af-mvol";

  const style = document.createElement("style");
  style.textContent = STYLE_TEXT;
  root.append(style);

  const bar = document.createElement("div");
  bar.className = "af-mvol-bar";

  const layoutLabel = document.createElement("label");
  layoutLabel.className = "af-mvol-field";
  layoutLabel.textContent = `${copy.layout} `;
  const layoutSelect = document.createElement("select");
  layoutSelect.className = "af-mvol-select";
  addOptions(layoutSelect, [
    ["mpr", copy.layoutMpr],
    ["axial", copy.axial],
    ["coronal", copy.coronal],
    ["sagittal", copy.sagittal],
  ]);
  layoutLabel.append(layoutSelect);

  const presetLabel = document.createElement("label");
  presetLabel.className = "af-mvol-field";
  presetLabel.textContent = `${copy.preset} `;
  const presetSelect = document.createElement("select");
  presetSelect.className = "af-mvol-select";
  addOptions(presetSelect, [
    ["auto", copy.presetAuto],
    ["full", copy.presetFull],
    ["brain", copy.presetBrain],
    ["bone", copy.presetBone],
    ["lung", copy.presetLung],
    ["soft", copy.presetSoft],
  ]);
  presetLabel.append(presetSelect);

  const centerLabel = document.createElement("label");
  centerLabel.className = "af-mvol-field";
  centerLabel.textContent = `${copy.windowCenter} `;
  const centerInput = document.createElement("input");
  centerInput.className = "af-mvol-num";
  centerInput.type = "number";
  centerInput.step = "any";
  centerInput.value = volume.stats.defaultWindow.center.toFixed(1);
  centerLabel.append(centerInput);

  const widthLabel = document.createElement("label");
  widthLabel.className = "af-mvol-field";
  widthLabel.textContent = `${copy.windowWidth} `;
  const widthInput = document.createElement("input");
  widthInput.className = "af-mvol-num";
  widthInput.type = "number";
  widthInput.step = "any";
  widthInput.min = "0.0001";
  widthInput.value = volume.stats.defaultWindow.width.toFixed(1);
  widthLabel.append(widthInput);

  const cmLabel = document.createElement("label");
  cmLabel.className = "af-mvol-field";
  cmLabel.textContent = `${copy.colormap} `;
  const colormapSelect = document.createElement("select");
  colormapSelect.className = "af-mvol-select";
  addOptions(colormapSelect, [
    ["grayscale", copy.cmGrayscale],
    ["viridis", copy.cmViridis],
    ["hot", copy.cmHot],
    ["turbo", copy.cmTurbo],
    ["bone", copy.cmBone],
  ]);
  cmLabel.append(colormapSelect);

  const timeGroup = document.createElement("label");
  timeGroup.className = "af-mvol-field";
  timeGroup.textContent = `${copy.timepoint} `;
  const timeSlider = document.createElement("input");
  timeSlider.type = "range";
  timeSlider.min = "0";
  timeSlider.max = String(Math.max(0, volume.dimT - 1));
  timeSlider.value = "0";
  const timeValue = document.createElement("span");
  timeValue.textContent = `1 / ${volume.dimT}`;
  timeGroup.append(timeSlider, timeValue);
  if (volume.dimT <= 1) timeGroup.hidden = true;

  const crosshairBtn = document.createElement("button");
  crosshairBtn.type = "button";
  crosshairBtn.className = "af-mvol-btn";
  crosshairBtn.textContent = copy.crosshair;
  crosshairBtn.setAttribute("aria-pressed", "true");

  const metadataBtn = document.createElement("button");
  metadataBtn.type = "button";
  metadataBtn.className = "af-mvol-btn";
  metadataBtn.textContent = copy.metadata;
  metadataBtn.setAttribute("aria-pressed", "false");

  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "af-mvol-btn";
  resetBtn.textContent = copy.reset;

  if (volume.components > 1) {
    presetLabel.hidden = true;
    centerLabel.hidden = true;
    widthLabel.hidden = true;
    cmLabel.hidden = true;
  }

  bar.append(
    layoutLabel,
    presetLabel,
    centerLabel,
    widthLabel,
    cmLabel,
    timeGroup,
    crosshairBtn,
    metadataBtn,
    resetBtn,
  );

  const body = document.createElement("div");
  body.className = "af-mvol-body";

  const grid = document.createElement("div");
  grid.className = "af-mvol-grid";
  grid.dataset.layout = "mpr";

  const [nx, ny, nz] = volume.dims;
  const panes: Record<VolumePlane, SlicePaneUi> = {
    axial: createSlicePane("axial", copy.axial, nz - 1),
    coronal: createSlicePane("coronal", copy.coronal, ny - 1),
    sagittal: createSlicePane("sagittal", copy.sagittal, nx - 1),
  };
  grid.append(panes.axial.container, panes.coronal.container, panes.sagittal.container);

  const metadataDrawer = document.createElement("aside");
  metadataDrawer.className = "af-mvol-meta";
  metadataDrawer.hidden = true;
  const dl = document.createElement("dl");
  for (const entry of volume.metadata) {
    const dt = document.createElement("dt");
    dt.textContent = entry.key;
    const dd = document.createElement("dd");
    dd.textContent = entry.value;
    dl.append(dt, dd);
  }
  metadataDrawer.append(dl);

  body.append(grid, metadataDrawer);

  const status = document.createElement("div");
  status.className = "af-mvol-status";
  const statusReadout = document.createElement("span");
  status.append(statusReadout);

  root.append(bar, body, status);

  return {
    root,
    layoutSelect,
    presetSelect,
    centerInput,
    widthInput,
    colormapSelect,
    timeGroup,
    timeSlider,
    timeValue,
    crosshairBtn,
    metadataBtn,
    resetBtn,
    grid,
    panes,
    metadataDrawer,
    statusReadout,
  };
}

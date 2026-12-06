import { selectMessages, type Locale } from "@anyfile/viewer-protocol";

export interface MedicalVolumeCopy {
  readonly loading: string;
  readonly invalid: string;
  readonly limit: string;
  readonly missingRelated: string;
  readonly environment: string;
  readonly failed: string;
  readonly layout: string;
  readonly layoutMpr: string;
  readonly axial: string;
  readonly coronal: string;
  readonly sagittal: string;
  readonly windowCenter: string;
  readonly windowWidth: string;
  readonly preset: string;
  readonly presetAuto: string;
  readonly presetFull: string;
  readonly presetBrain: string;
  readonly presetBone: string;
  readonly presetLung: string;
  readonly presetSoft: string;
  readonly colormap: string;
  readonly cmGrayscale: string;
  readonly cmViridis: string;
  readonly cmHot: string;
  readonly cmTurbo: string;
  readonly cmBone: string;
  readonly timepoint: string;
  readonly crosshair: string;
  readonly metadata: string;
  readonly voxelLabel: string;
  readonly physicalLabel: string;
  readonly valueLabel: string;
  readonly reset: string;
}

const MESSAGES: Readonly<{ en: MedicalVolumeCopy; "zh-CN": MedicalVolumeCopy }> = {
  en: {
    loading: "Decoding medical volume…",
    invalid: "This file is not a valid NIfTI or NRRD volume.",
    limit: "This volume exceeds the local memory or size limit.",
    missingRelated: "This detached header references a companion voxel file. Open the folder containing both files.",
    environment: "This browser environment does not support volume rendering.",
    failed: "Unable to open this volume file.",
    layout: "View",
    layoutMpr: "3-Plane MPR",
    axial: "Axial",
    coronal: "Coronal",
    sagittal: "Sagittal",
    windowCenter: "L",
    windowWidth: "W",
    preset: "Preset",
    presetAuto: "Auto (2–98%)",
    presetFull: "Full Range",
    presetBrain: "Brain (40 / 80)",
    presetBone: "Bone (300 / 1500)",
    presetLung: "Lung (-600 / 1500)",
    presetSoft: "Soft Tissue (40 / 400)",
    colormap: "Colormap",
    cmGrayscale: "Grayscale",
    cmViridis: "Viridis",
    cmHot: "Hot",
    cmTurbo: "Turbo",
    cmBone: "Bone",
    timepoint: "Time",
    crosshair: "Crosshair",
    metadata: "Metadata",
    voxelLabel: "Voxel",
    physicalLabel: "Physical",
    valueLabel: "Value",
    reset: "Reset",
  },
  "zh-CN": {
    loading: "正在解码体数据…",
    invalid: "此文件不是有效的 NIfTI 或 NRRD 体数据。",
    limit: "此体数据超过本地大小或内存上限。",
    missingRelated: "该分离头文件引用了配套体素数据文件，请打开包含这两个文件的文件夹。",
    environment: "当前浏览器环境不支持体数据渲染。",
    failed: "无法打开此体数据文件。",
    layout: "视图",
    layoutMpr: "三视图 MPR",
    axial: "轴位 (Axial)",
    coronal: "冠位 (Coronal)",
    sagittal: "矢位 (Sagittal)",
    windowCenter: "窗位",
    windowWidth: "窗宽",
    preset: "窗预设",
    presetAuto: "自动 (2–98%)",
    presetFull: "全范围",
    presetBrain: "脑组织 (40 / 80)",
    presetBone: "骨窗 (300 / 1500)",
    presetLung: "肺窗 (-600 / 1500)",
    presetSoft: "软组织 (40 / 400)",
    colormap: "伪彩",
    cmGrayscale: "灰度",
    cmViridis: "Viridis",
    cmHot: "热力",
    cmTurbo: "Turbo",
    cmBone: "骨骼",
    timepoint: "时相",
    crosshair: "十字线",
    metadata: "元数据",
    voxelLabel: "体素",
    physicalLabel: "物理坐标",
    valueLabel: "灰度值",
    reset: "重置",
  },
};

export function getMedicalVolumeCopy(locale: Locale): MedicalVolumeCopy {
  return selectMessages(locale, MESSAGES);
}

import { selectMessages, type Locale } from "@anyfile/viewer-protocol";

export interface GpuTextureCopy {
  readonly loading: string;
  readonly decoding: string;
  readonly ready: string;
  readonly mipLabel: string;
  readonly faceLabel: string;
  readonly crossView: string;
  readonly layerLabel: string;
  readonly depthLabel: string;
  readonly channelLabel: string;
  readonly channelRgba: string;
  readonly channelRgb: string;
  readonly channelR: string;
  readonly channelG: string;
  readonly channelB: string;
  readonly channelA: string;
  readonly channelNormal: string;
  readonly exposureLabel: string;
  readonly fitLabel: string;
  readonly actualSizeLabel: string;
  readonly zoomInLabel: string;
  readonly zoomOutLabel: string;
  readonly resetLabel: string;
  readonly metadataLabel: string;
  readonly metadataTitle: string;
  readonly containerField: string;
  readonly formatField: string;
  readonly dimensionsField: string;
  readonly mipmapsField: string;
  readonly facesField: string;
  readonly layersField: string;
  readonly colorSpaceField: string;
  readonly supercompressionField: string;
  readonly fileSizeField: string;
  readonly kvdTitle: string;
  readonly metadataOnlyTitle: string;
  readonly metadataOnlyNote: string;
  readonly hoverPrompt: string;
  readonly decodeError: string;
  readonly srgb: string;
  readonly linear: string;
  readonly hdrLinear: string;
}

const MESSAGES: Record<"en" | "zh-CN", GpuTextureCopy> = {
  en: {
    loading: "Reading GPU texture header…",
    decoding: "Decoding GPU texture in Worker…",
    ready: "GPU texture ready",
    mipLabel: "Mip",
    faceLabel: "Face",
    crossView: "Cross (4×3)",
    layerLabel: "Layer",
    depthLabel: "Depth",
    channelLabel: "Channel",
    channelRgba: "RGBA",
    channelRgb: "RGB (Opaque)",
    channelR: "R (Red)",
    channelG: "G (Green)",
    channelB: "B (Blue)",
    channelA: "A (Alpha)",
    channelNormal: "Normal (RG→XYZ)",
    exposureLabel: "EV",
    fitLabel: "Fit",
    actualSizeLabel: "100%",
    zoomInLabel: "+",
    zoomOutLabel: "−",
    resetLabel: "Reset",
    metadataLabel: "Info",
    metadataTitle: "Texture Metadata",
    containerField: "Container",
    formatField: "Pixel Format",
    dimensionsField: "Dimensions",
    mipmapsField: "Mipmaps",
    facesField: "Faces",
    layersField: "Array Layers",
    colorSpaceField: "Color Space",
    supercompressionField: "Supercompression",
    fileSizeField: "File Size",
    kvdTitle: "Key-Value Metadata",
    metadataOnlyTitle: "Metadata Preview Only",
    metadataOnlyNote: "Header and mipmap structure were parsed, but this texture format is not decoded to pixels by the built-in decoder.",
    hoverPrompt: "Move pointer over texture to inspect pixels",
    decodeError: "Failed to decode selected surface.",
    srgb: "sRGB",
    linear: "Linear",
    hdrLinear: "Linear HDR (ACES)",
  },
  "zh-CN": {
    loading: "正在读取 GPU 纹理头…",
    decoding: "正在 Worker 中解码 GPU 纹理…",
    ready: "GPU 纹理已就绪",
    mipLabel: "Mip",
    faceLabel: "面",
    crossView: "展开图 (4×3)",
    layerLabel: "图层",
    depthLabel: "深度",
    channelLabel: "通道",
    channelRgba: "RGBA",
    channelRgb: "RGB（不透明）",
    channelR: "R（红）",
    channelG: "G（绿）",
    channelB: "B（蓝）",
    channelA: "A（透明）",
    channelNormal: "法线（RG→XYZ）",
    exposureLabel: "曝光",
    fitLabel: "适配",
    actualSizeLabel: "100%",
    zoomInLabel: "+",
    zoomOutLabel: "−",
    resetLabel: "重置",
    metadataLabel: "信息",
    metadataTitle: "纹理元数据",
    containerField: "容器",
    formatField: "像素格式",
    dimensionsField: "尺寸",
    mipmapsField: "Mipmap 层级",
    facesField: "立方体贴图面",
    layersField: "数组层数",
    colorSpaceField: "色彩空间",
    supercompressionField: "超压缩",
    fileSizeField: "文件大小",
    kvdTitle: "键值元数据",
    metadataOnlyTitle: "仅元数据预览",
    metadataOnlyNote: "已解析纹理头与 Mipmap 结构，但内置解码器暂不支持将该压缩格式解码为像素。",
    hoverPrompt: "移动鼠标至纹理上查看像素值",
    decodeError: "所选表面解码失败。",
    srgb: "sRGB",
    linear: "线性",
    hdrLinear: "线性 HDR（ACES 色调映射）",
  },
};

export function getGpuTextureCopy(locale: Locale): GpuTextureCopy {
  return selectMessages(locale, MESSAGES);
}

import { defineFormat } from "./define-format";

export const dicomFormat = defineFormat("dcm", "images-video", 3,
  {
    name: "DICOM medical image", title: "Open DICOM DCM Files Online",
    description: "View native, RLE and JPEG DICOM frames, adjust window settings and inspect metadata locally.",
    introduction: "DICOM stores medical images with examination and encoding information. Anyfile reads Part 10 files locally, decoding native, RLE Lossless, JPEG Baseline/8-bit Extended and JPEG Lossless frames on demand without uploading the file.",
    canShow: ["8/16-bit grayscale and 8-bit RGB/YBR frames in native, RLE Lossless and common JPEG transfer syntaxes", "Multi-frame navigation, window center/width, zoom and rotation", "Modality, study date, transfer syntax and image properties"],
    limitations: ["JPEG 2000, JPEG-LS, 12-bit JPEG Extended, LUTs and enhanced per-frame transformations are metadata-only", "No cross-file series, 3D reconstruction or extensionless file detection", "Headers are limited to 8 MiB and frames to 16 Mi pixels"],
    faq: [{ question: "Why do some DICOM files show only metadata?", answer: "DICOM supports many encodings and image transformations. This viewer decodes native uncompressed, RLE Lossless, JPEG Baseline/8-bit Extended and JPEG Lossless frames; JPEG 2000, JPEG-LS and other unsupported encodings remain available for metadata inspection." }],
  },
  {
    name: "DICOM 医学影像", title: "在线打开 DICOM DCM 文件",
    description: "在浏览器本地查看原生、RLE 与 JPEG 压缩 DICOM 影像帧，调整窗宽窗位并检查影像元数据。",
    introduction: "DICOM 同时保存医学影像、检查信息和编码信息。Anyfile 在本地读取 Part 10 文件，按需解码原生、RLE 无损、JPEG Baseline/8-bit Extended 与 JPEG 无损像素帧，全程不上传文件。",
    canShow: ["原生、RLE 无损与常见 JPEG 传输语法的 8/16 位灰度及 8 位 RGB/YBR 影像", "多帧切换、窗宽窗位、缩放和旋转", "检查类型、日期、传输语法与影像属性"],
    limitations: ["JPEG 2000、JPEG-LS、12-bit JPEG Extended、LUT 与增强逐帧变换仅显示元数据", "不提供跨文件序列、三维重建或无扩展名文件识别", "文件头上限 8 MiB，单帧上限约 1677 万像素"],
    faq: [{ question: "为什么有些 DICOM 文件只能显示元数据？", answer: "DICOM 支持多种编码和影像变换。当前查看器支持原生未压缩、RLE 无损、JPEG Baseline/8-bit Extended 与 JPEG 无损帧；JPEG 2000、JPEG-LS 等暂不支持的编码仍可查看元数据。" }],
  },
  { possibleLevels: [1, 3], verification: "pending" }, undefined, ["dicom"],
);

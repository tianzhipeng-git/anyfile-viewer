import { defineFormat } from "./define-format";

export const niiFormat = defineFormat(
  "nii",
  "images-video",
  4,
  {
    name: "NIfTI neuroimaging volume",
    title: "Open NIfTI NII & NII.GZ Files Online",
    description: "View 3D and 4D NIfTI scans locally with axial, coronal and sagittal slices and window/level controls.",
    introduction: "NIfTI stores 3D and 4D medical and neuroimaging volumes together with voxel spacing and coordinate orientation. Anyfile decodes NIfTI-1 and NIfTI-2 files (including .nii.gz) locally without uploading sensitive scans.",
    canShow: [
      "Synchronized axial, coronal and sagittal tri-planar slices with crosshair navigation",
      "Window/level presets, scientific colormaps and 4D timepoint scrubbing",
      "Voxel coordinates, physical millimeter readout, intensity values and header metadata",
    ],
    limitations: [
      "Detached .hdr/.img pairs require a single-file .nii or .nii.gz volume",
      "Read-only orthogonal 2D slicing; no 3D volume rendering or segmentation",
      "Files are limited to 256 MiB input, 512 MiB decompressed and 128 million voxels",
    ],
    faq: [
      {
        question: "Are my medical scans uploaded to a server?",
        answer: "No. NIfTI decompression and slice rendering run entirely inside your browser, so scan data never leaves your device.",
      },
    ],
  },
  {
    name: "NIfTI 神经影像体数据",
    title: "在线打开 NIfTI NII 与 NII.GZ 文件",
    description: "在浏览器本地查看三维与四维 NIfTI 医学影像，支持轴位、冠位和矢位三视图切片与窗宽窗位调节。",
    introduction: "NIfTI 用于保存三维和四维医学与脑影像体数据，同时记录体素间距与空间坐标。Anyfile 在本地解码 NIfTI-1 与 NIfTI-2（含 .nii.gz），敏感影像全程不上传。",
    canShow: [
      "同步轴位、冠位与矢位三视图切片及联动十字线定位",
      "窗宽窗位调节、常用医学窗预设、伪彩映射与四维时相切换",
      "体素坐标、物理毫米坐标、灰度读数与完整文件头信息",
    ],
    limitations: [
      "暂不支持分离式 .hdr/.img 成对文件，需使用单文件 .nii 或 .nii.gz",
      "仅提供只读正交二维切片，不提供三维体渲染或影像标注",
      "单文件上限 256 MiB、解压上限 512 MiB、体素上限 1.28 亿",
    ],
    faq: [
      {
        question: "医学影像会上传到服务器吗？",
        answer: "不会。NIfTI 解压与切片渲染全部在本地浏览器中完成，影像数据不会离开您的设备。",
      },
    ],
  },
  { possibleLevels: [2, 4], verification: "pending" },
  undefined,
  ["nii.gz"],
);

export const nrrdFormat = defineFormat(
  "nrrd",
  "images-video",
  4,
  {
    name: "NRRD scientific volume",
    title: "Open NRRD & NHDR Volume Files Online",
    description: "Inspect NRRD 3D and 4D medical and scientific volumes locally with tri-planar slices, window/level and colormaps.",
    introduction: "NRRD (Nearly Raw Raster Data) is widely used in medical imaging and scientific visualization tools such as 3D Slicer. Anyfile opens raw, gzip and ASCII NRRD volumes locally in your browser without uploading data.",
    canShow: [
      "Tri-planar axial, coronal and sagittal slices with synchronized crosshairs",
      "Window/level adjustment, scientific colormaps and RGB/RGBA volume display",
      "Space directions, voxel spacing, physical coordinates and custom header fields",
    ],
    limitations: [
      "Detached .nhdr headers require opening the folder containing the referenced data file",
      "Exotic encodings such as bzip2 or hex are not decoded",
      "Files are limited to 256 MiB input, 512 MiB decompressed and 128 million voxels",
    ],
    faq: [
      {
        question: "How do I open a detached .nhdr file?",
        answer: "Open the folder containing both the .nhdr header and its companion data file so the viewer can read the referenced volume locally.",
      },
    ],
  },
  {
    name: "NRRD 科学体数据",
    title: "在线打开 NRRD 与 NHDR 体数据文件",
    description: "在浏览器本地查看 NRRD 三维与四维医学及科学体数据，支持三视图切片、窗宽窗位与伪彩映射。",
    introduction: "NRRD 是 3D Slicer 等医学影像与科学可视化软件常用的体数据格式。Anyfile 在本地解析 raw、gzip 与 ASCII 编码的 NRRD 体数据，无需上传文件。",
    canShow: [
      "同步轴位、冠位与矢位三视图切片及联动十字线定位",
      "窗宽窗位调节、伪彩映射与 RGB/RGBA 彩色体数据显示",
      "空间方向、体素间距、物理坐标与自定义键值元数据",
    ],
    limitations: [
      "分离式 .nhdr 头文件需打开包含配套数据文件的文件夹",
      "暂不支持 bzip2 或 hex 等非常见编码",
      "单文件上限 256 MiB、解压上限 512 MiB、体素上限 1.28 亿",
    ],
    faq: [
      {
        question: "如何打开分离式 .nhdr 文件？",
        answer: "请直接打开包含 .nhdr 头文件及其配套数据文件的文件夹，查看器会在本地读取配套体素数据。",
      },
    ],
  },
  { possibleLevels: [1, 3, 4], verification: "pending" },
  undefined,
  ["nhdr"],
);

import { defineFormat } from "./define-format";

const usdAlternatives = [
  {
    name: "Blender",
    url: "https://www.blender.org/",
    reason: {
      en: "Inspect and edit complex OpenUSD stages, references, shaders and animations.",
      "zh-CN": "查看与编辑复杂 OpenUSD 场景、外部引用、着色器与动画。",
    },
  },
];

const splatAlternatives = [
  {
    name: "SuperSplat",
    url: "https://playcanvas.com/supersplat/editor",
    reason: {
      en: "Crop, clean up and edit 3D Gaussian Splatting captures beyond read-only viewing.",
      "zh-CN": "裁剪、清理与编辑 3D 高斯泼溅模型，补足只读预览之外的编辑能力。",
    },
  },
];

export const scene3dFormats = [
  defineFormat(
    "usd",
    "3d-models",
    3,
    {
      name: "OpenUSD 3D scene",
      title: "View USD, USDA and USDC 3D Scenes Online",
      description: "Open standalone ASCII USDA and binary USDC scenes locally with interactive 3D orbit.",
      introduction: "OpenUSD (.usd, .usda, .usdc) is Pixar's open interchange format for 3D scenes, available in human-readable ASCII (USDA) and compact binary crate (USDC) encodings. Anyfile parses standalone layers locally and displays meshes, transforms and basic preview materials.",
      canShow: [
        "ASCII USDA and binary Crate USDC 3D meshes, transforms and object hierarchy",
        "Basic UsdPreviewSurface material colors, roughness and metallic properties",
        "Interactive orbit, walkthrough, wireframe mode and standard views",
      ],
      limitations: [
        "External file references and loose textures outside the file are not fetched",
        "256 MiB input limit; no skeletal animation, physics or MaterialX shaders",
        "Requires WebGL 2",
      ],
      faq: [
        {
          question: "What is the difference between USD, USDA, USDC and USDZ?",
          answer: "USDA is text-based, USDC is binary Crate, USD can contain either, and USDZ packages a USD layer with its textures into a single archive.",
        },
        {
          question: "Why are external textures missing from a standalone USD file?",
          answer: "Standalone .usd, .usda and .usdc files often reference separate image files on disk. Package them as .usdz to include embedded textures.",
        },
      ],
    },
    {
      name: "OpenUSD 三维场景",
      title: "在线查看 USD、USDA 与 USDC 三维场景",
      description: "在浏览器本地打开文本 USDA 与二进制 USDC 场景文件，交互旋转浏览网格、层级结构与基础材质。",
      introduction: "OpenUSD（.usd、.usda、.usdc）是 Pixar 开源的三维场景交换格式，包含可读文本（USDA）与紧凑二进制（USDC）两种编码。Anyfile 在本地解析独立场景层并展示网格、变换与基础预览材质。",
      canShow: [
        "文本 USDA 与二进制 Crate USDC 的三维网格、变换与对象树",
        "基础 UsdPreviewSurface 材质颜色、粗糙度与金属度",
        "交互旋转、自由漫游、线框模式与标准视图",
      ],
      limitations: [
        "不加载文件外部引用的子场景或独立贴图文件",
        "输入上限 256 MiB；不支持骨骼动画、物理模拟或 MaterialX",
        "需要 WebGL 2",
      ],
      faq: [
        {
          question: "USD、USDA、USDC 和 USDZ 有什么区别？",
          answer: "USDA 是纯文本，USDC 是二进制 Crate，USD 两者皆可，USDZ 则是将 USD 场景与贴图打包在一起的归档文件。",
        },
        {
          question: "为什么独立 USD 文件缺少贴图？",
          answer: "独立的 .usd/.usda/.usdc 常引用磁盘上的外部图片；若需随文件一起预览贴图，请打包为 .usdz。",
        },
      ],
    },
    { verification: "pending" },
    usdAlternatives,
    ["usda", "usdc"],
  ),
  defineFormat(
    "splat",
    "3d-models",
    3,
    {
      name: "3D Gaussian Splatting (.splat)",
      title: "View 3D Gaussian Splat (.splat) Files Online",
      description: "Open binary .splat 3D Gaussian Splatting captures locally with real-time WebGL 2 orbit.",
      introduction: "The .splat format stores 3D Gaussian Splatting captures as tightly packed 32-byte records containing position, scale, color, opacity and rotation. Anyfile decodes splats locally in a background worker and displays them with real-time depth sorting.",
      canShow: [
        "Anisotropic 3D Gaussian ellipsoids with color, opacity and orientation",
        "Real-time viewpoint depth sorting, orbit, zoom and walkthrough controls",
        "Splat count and bounding-box dimensions",
      ],
      limitations: [
        "256 MiB input limit and up to 2 million splats displayed (uniformly sampled above the cap)",
        "Standard 32-byte binary .splat layout only; requires WebGL 2",
        "Read-only preview without cropping, filtering or editing",
      ],
      faq: [
        {
          question: "How large a .splat capture can I open?",
          answer: "Files up to 256 MiB are accepted. Captures above 2 million splats are uniformly sampled so your browser stays responsive.",
        },
        {
          question: "Do my 3D scan files leave my device?",
          answer: "No. Decoding and WebGL display happen entirely in your browser.",
        },
      ],
    },
    {
      name: "3D 高斯泼溅（.splat）",
      title: "在线查看 3D 高斯泼溅（.splat）文件",
      description: "在浏览器本地打开标准二进制 .splat 三维高斯泼溅文件，支持 WebGL 2 实时深度排序与交互旋转漫游。",
      introduction: ".splat 格式以紧凑的 32 字节记录保存每个三维高斯的位置、尺度、颜色、不透明度与旋转。Anyfile 在本地 Worker 中解码并通过实时深度排序进行交互预览。",
      canShow: [
        "带颜色、不透明度与方向的三维各向异性高斯椭球",
        "按视角实时深度排序、交互旋转缩放与自由漫游",
        "高斯点数量与三维包围盒尺寸",
      ],
      limitations: [
        "输入上限 256 MiB，最多显示 200 万个高斯点（超出时均匀抽样）",
        "仅支持标准 32 字节二进制 .splat 布局；需要 WebGL 2",
        "仅提供只读预览，不支持裁剪、筛选或编辑",
      ],
      faq: [
        {
          question: "最大可以打开多大的 .splat 文件？",
          answer: "支持最大 256 MiB 的文件。超过 200 万个高斯点时会自动均匀抽样，保证浏览器流畅响应。",
        },
        {
          question: "三维扫描数据会上传吗？",
          answer: "不会。解码与 WebGL 显示全部在浏览器本地完成。",
        },
      ],
    },
    { verification: "pending" },
    splatAlternatives,
  ),
  defineFormat(
    "spz",
    "3d-models",
    3,
    {
      name: "SPZ compressed Gaussian splat",
      title: "View Compressed SPZ Gaussian Splat Files Online",
      description: "Open Niantic and Scaniverse .spz Gaussian Splatting files locally with 3D orbit controls.",
      introduction: "SPZ is a compact gzip-compressed format for 3D Gaussian Splatting captures popularized by Niantic and Scaniverse, typically reducing file size by roughly 10x compared to PLY. Anyfile decompresses SPZ v1, v2 and v3 files locally with bounded memory and displays the splats in WebGL 2.",
      canShow: [
        "SPZ v1, v2 and v3 Gaussian positions, scales, rotations, opacity and base colors",
        "Real-time depth-sorted 3D orbit, zoom and walkthrough viewing",
        "Splat count, SPZ version and bounding dimensions",
      ],
      limitations: [
        "256 MiB compressed and decompressed limits; up to 2 million splats displayed",
        "Base (degree 0) color is displayed; view-dependent higher-order spherical harmonics are omitted",
        "Requires WebGL 2; read-only viewing without editing",
      ],
      faq: [
        {
          question: "Which SPZ versions are supported?",
          answer: "Anyfile supports SPZ v1 (half-float positions), SPZ v2 (24-bit fixed-point positions) and SPZ v3 (smallest-three quaternion rotations).",
        },
        {
          question: "Why does SPZ load faster than PLY or SPLAT?",
          answer: "SPZ quantizes positions, scales and rotations and compresses them with gzip, making spatial captures much smaller to read locally.",
        },
      ],
    },
    {
      name: "SPZ 压缩高斯泼溅",
      title: "在线查看 SPZ 压缩 3D 高斯泼溅文件",
      description: "在浏览器本地打开 Niantic / Scaniverse 导出的 .spz 压缩高斯泼溅文件，交互旋转浏览三维扫描场景。",
      introduction: "SPZ 是由 Niantic 与 Scaniverse 推广的 gzip 压缩 3D 高斯泼溅格式，体积通常比 PLY 小约 10 倍。Anyfile 在本地有界解压 SPZ v1/v2/v3 文件并在 WebGL 2 中交互展示。",
      canShow: [
        "SPZ v1、v2 与 v3 的高斯位置、尺度、旋转、不透明度与基础颜色",
        "实时深度排序的三维旋转、缩放与自由漫游",
        "高斯点数量、SPZ 版本与包围盒尺寸",
      ],
      limitations: [
        "压缩输入与解压后体积上限均为 256 MiB，最多显示 200 万个高斯点",
        "显示 0 阶基础色，不计算随视角变化的高阶球谐光照",
        "需要 WebGL 2；仅提供只读查看，不支持编辑",
      ],
      faq: [
        {
          question: "支持哪些 SPZ 版本？",
          answer: "支持 SPZ v1（半浮点坐标）、SPZ v2（24 位定点坐标）与 SPZ v3（最小三元四元数旋转）。",
        },
        {
          question: "为什么 SPZ 比 PLY 或 SPLAT 体积小得多？",
          answer: "SPZ 对坐标、尺度与旋转做了量化并结合 gzip 压缩，大幅减小三维扫描文件的存储体积。",
        },
      ],
    },
    { verification: "pending" },
    splatAlternatives,
  ),
];

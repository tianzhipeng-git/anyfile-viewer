import { defineFormat } from "./define-format";

const usdAlternatives = [
  {
    name: "Blender",
    url: "https://www.blender.org/",
    reason: {
      en: "Edit OpenUSD scenes, shaders, rigging and animations beyond read-only browser viewing.",
      "zh-CN": "编辑 OpenUSD 场景、材质、骨骼与动画，补足浏览器只读预览之外的工作流。",
    },
  },
];

export const usdzFormat = defineFormat(
  "usdz",
  "3d-models",
  3,
  {
    name: "USDZ 3D scene",
    title: "View USDZ 3D Models Online",
    description: "Open USDZ 3D packages locally with orbit, zoom, standard views and embedded textures.",
    introduction: "USDZ packages an OpenUSD scene layer together with its textures into a single archive widely used in Apple AR and 3D product workflows. Anyfile unpacks the package locally, parses the root USD layer and embedded PNG or JPEG textures, and lets you orbit and inspect the 3D scene in your browser.",
    canShow: [
      "3D meshes, transforms, object hierarchy and UsdPreviewSurface materials",
      "Embedded PNG and JPEG textures inside the USDZ package",
      "Interactive orbit, zoom, walkthrough, wireframe and object visibility controls",
    ],
    limitations: [
      "256 MiB input, 2,048 entries and 64 million total texture pixels",
      "Read-only preview; no AR placement, skeletal animation, physics or MaterialX shaders",
      "Requires WebGL 2; invalid packages fall back to archive listing",
    ],
    faq: [
      {
        question: "Can I open Apple USDZ files on Windows or Android?",
        answer: "Yes. Anyfile unpacks and displays USDZ 3D geometry and embedded textures directly in your browser using WebGL 2, without requiring macOS, iOS or Quick Look.",
      },
      {
        question: "Are my USDZ 3D models uploaded to a server?",
        answer: "No. Unpacking, geometry parsing and texture decoding all happen locally on your device.",
      },
    ],
  },
  {
    name: "USDZ 三维场景",
    title: "在线查看 USDZ 3D 模型（支持 Windows 与安卓）",
    description: "无需安装 Apple Quick Look，在浏览器本地打开 USDZ 三维模型，支持旋转缩放、标准视图与内嵌纹理预览。",
    introduction: "USDZ 将 OpenUSD 场景层与贴图打包在单个归档中，广泛用于 Apple AR 与三维展示。Anyfile 在本地解包并解析根 USD 层及内嵌 PNG/JPEG 纹理，在浏览器中直接交互浏览三维场景。",
    canShow: [
      "三维网格、层级变换、对象树与 UsdPreviewSurface 基础材质",
      "USDZ 包内嵌的 PNG 与 JPEG 贴图纹理",
      "交互式旋转、缩放、自由漫游、线框切换与对象显隐",
    ],
    limitations: [
      "输入上限 256 MiB、最多 2,048 个条目、纹理总像素上限 6,400 万",
      "仅提供只读预览，不支持 AR 实景放置、骨骼动画、物理模拟或 MaterialX",
      "需要 WebGL 2；结构异常的包会回退为归档列表查看",
    ],
    faq: [
      {
        question: "在 Windows 或安卓上也能打开 Apple USDZ 文件吗？",
        answer: "可以。Anyfile 在浏览器本地通过 WebGL 2 直接解包并显示 USDZ 几何与内嵌贴图，不依赖 macOS、iOS 或 Quick Look。",
      },
      {
        question: "USDZ 模型会上传到服务器吗？",
        answer: "不会。解包、几何解析和贴图解码均在当前设备本地完成。",
      },
    ],
  },
  { verification: "pending" },
  usdAlternatives,
);

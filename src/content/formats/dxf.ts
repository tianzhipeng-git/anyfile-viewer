import { defineFormat } from "./define-format";

export const dxfFormat = defineFormat("dxf", "engineering", 3,
  {
    name: "DXF CAD drawing",
    title: "Open DXF Engineering Drawings Online",
    description: "View DXF drawings in 2D or 3D and zoom in to inspect details.",
    introduction: "DXF is the widely used AutoCAD Drawing Exchange Format for 2D and 3D engineering geometry. Anyfile parses common lines, polylines, circles, arcs, ellipses, text and blocks, then renders them on a zoomable local canvas.",
    canShow: ["ASCII and Binary DXF files with lines, polylines, circles, arcs and ellipses", "Text, blocks and layer colors", "Standard views, orbit, pan, zoom and layer visibility"],
    limitations: ["Hatches, dimensions and advanced styling are simplified", "General OCS extrusions, exact splines and paper space are simplified", "DWG native drawings are not included in this viewer"],
    faq: [{
      question: "Can Anyfile open DWG files?",
      answer: "Yes. Anyfile opens DWG with its separate local DWG viewer; this viewer handles ASCII and Binary DXF.",
    }],
  },
  {
    name: "DXF 工程图",
    title: "在线打开 DXF 工程图",
    description: "以 2D 或 3D 方式查看 DXF 工程图，放大检查细节。",
    introduction: "DXF 是 AutoCAD 广泛使用的 Drawing Exchange Format，用于保存 二维与三维工程几何。Anyfile 解析常见直线、多段线、圆、圆弧、椭圆、文字与图块，并在可缩放画布中本地渲染。",
    canShow: ["ASCII 与二进制 DXF 中的直线、多段线、圆、圆弧与椭圆", "文字、图块与图层颜色", "标准视图、三维旋转、平移、缩放与图层显隐"],
    limitations: ["剖面线、标注和高级样式会被简化", "通用 OCS 挤出、精确样条与图纸空间会被简化", "此查看器不包含原生 DWG 图档"],
    faq: [{
      question: "Anyfile 能打开 DWG 文件吗？",
      answer: "可以，Anyfile 使用独立的本地 DWG 查看器打开 DWG；此查看器处理 ASCII 与二进制 DXF。",
    }],
  },
  {
    possibleLevels: [3],
    conditions: {
      en: ["ASCII and Binary DXF files with supported geometry", "Both R10–R12 single-byte and R13+ two-byte Binary DXF group codes are supported"],
      "zh-CN": ["受支持几何的 ASCII 与二进制 DXF 文件", "支持 R10–R12 单字节与 R13+ 双字节组码的二进制 DXF"],
    },
    verification: "pending",
  },
);

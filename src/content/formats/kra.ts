import { defineFormat } from "./define-format";

export const kraFormat = defineFormat("kra", "graphic-design", 3,
  {
    name: "Krita document",
    title: "Open KRA Files Online",
    description: "Preview the combined image and layer stack of a Krita document without installing Krita.",
    introduction: "KRA is Krita's native layered-paint document, stored as a ZIP container. Anyfile validates the archive, reads the layer tree from its document metadata and shows the saved composite in a zoomable canvas.",
    canShow: ["Saved composite artwork", "Canvas size and the full layer tree", "Layer groups, visibility and opacity"],
    limitations: ["Layers cannot be toggled or edited", "Only the saved composite is shown; Krita tile data is not decoded", "Files over 512 MiB are rejected"],
    faq: [{ question: "Can Anyfile open any Krita document?", answer: "It reads the composite and layer tree of standard KRA files. Files without a saved composite still list their layers but show no image." }],
  },
  {
    name: "Krita 文档",
    title: "在线打开 KRA 文件",
    description: "无需安装 Krita，即可预览 Krita 文档的合成图与图层结构。",
    introduction: "KRA 是 Krita 的原生分层绘画文档，以 ZIP 容器存储。Anyfile 会校验归档、从文档元数据读取图层树，并在可缩放画布中展示已保存的合成图。",
    canShow: ["已保存的合成图稿", "画布尺寸与完整图层树", "图层组、可见性与不透明度"],
    limitations: ["不能切换或编辑图层", "仅显示已保存的合成图，不解码 Krita 分块数据", "超过 512 MiB 的文件会被拒绝"],
    faq: [{ question: "Anyfile 能打开所有 Krita 文档吗？", answer: "可读取标准 KRA 文件的合成图与图层树；没有保存合成图的文件仍可列出图层，但不显示图像。" }],
  },
  { verification: "pending" });

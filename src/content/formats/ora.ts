import { defineFormat } from "./define-format";

export const oraFormat = defineFormat("ora", "graphic-design", 3,
  {
    name: "OpenRaster image",
    title: "Open ORA Files Online",
    description: "Preview the combined image and layer stack of an OpenRaster file without GIMP or Krita.",
    introduction: "OpenRaster (ORA) is an open layered-image format used by GIMP, Krita and MyPaint. Anyfile validates the ZIP container, reads the layer stack and shows the saved composite in a zoomable canvas.",
    canShow: ["Saved composite artwork", "Canvas size and the full layer tree", "Layer visibility and opacity"],
    limitations: ["Layers cannot be toggled or edited", "Only the saved composite is shown; layers are not recomposited", "Files over 512 MiB are rejected"],
    faq: [{ question: "Can Anyfile edit individual OpenRaster layers?", answer: "No. The viewer displays the saved composite and the layer tree, but does not edit or re-mix individual layers." }],
  },
  {
    name: "OpenRaster 分层图像",
    title: "在线打开 ORA 文件",
    description: "无需 GIMP 或 Krita，即可预览 OpenRaster 分层图像的合成图与图层结构。",
    introduction: "OpenRaster（ORA）是 GIMP、Krita 与 MyPaint 使用的开放分层图像格式。Anyfile 会校验 ZIP 容器、读取图层结构，并在可缩放画布中展示已保存的合成图。",
    canShow: ["已保存的合成图稿", "画布尺寸与完整图层树", "图层可见性与不透明度"],
    limitations: ["不能切换或编辑图层", "仅显示已保存的合成图，不重新合成各图层", "超过 512 MiB 的文件会被拒绝"],
    faq: [{ question: "Anyfile 可以编辑 OpenRaster 的单独图层吗？", answer: "不可以。查看器展示已保存的合成图和图层结构，但不会编辑或重新混合各图层。" }],
  },
  { verification: "pending" });

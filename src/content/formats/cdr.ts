import { defineFormat } from "./define-format";

export const cdrFormat = defineFormat(
  "cdr",
  "graphic-design",
  4,
  {
    name: "CorelDRAW CDR",
    title: "Open CDR CorelDRAW Files Online",
    description: "View CDR and CDT CorelDRAW vector drawings page by page in your browser, with thumbnails and zoom and no upload.",
    introduction:
      "CDR is the native CorelDRAW vector illustration and print design format used for logos, packaging, signage and page layouts. Anyfile opens classic and modern CDR files locally on your device without installing CorelDRAW or uploading your artwork.",
    canShow: [
      "Multi-page vector paths, fills, curves, text blocks and embedded graphics",
      "Page thumbnails, zoom, fit-width and fit-page inspection",
    ],
    limitations: [
      "Complex live effects, mesh fills, custom textures and missing fonts may differ from CorelDRAW",
      "Read-only preview with no editing or export",
      "128 MiB file limit, 512 pages, 64 MiB total page output and a 30-second parsing budget",
    ],
    faq: [
      {
        question: "Do I need CorelDRAW to open CDR files on Mac or Windows?",
        answer:
          "No. Anyfile opens CorelDRAW drawings directly in your browser on macOS, Windows or Linux without installing CorelDRAW or uploading your design files.",
      },
      {
        question: "Which CorelDRAW versions are supported?",
        answer:
          "Both classic RIFF-based CorelDRAW files and modern X4+ ZIP-container CDR and CDT files are supported locally.",
      },
    ],
  },
  {
    name: "CorelDRAW CDR",
    title: "在线打开 CDR CorelDRAW 文件",
    description: "无需安装 CorelDRAW 或上传设计稿，在浏览器本地逐页查看 .cdr 与 .cdt 矢量设计文件。",
    introduction:
      "CDR 是 CorelDRAW 的原生矢量图形与印刷排版格式，广泛用于标志、包装、海报与版式设计。Anyfile 直接在本地浏览器中解析并预览新旧版 CDR 文件，无需安装 CorelDRAW，也不上传设计稿。",
    canShow: [
      "多页矢量路径、曲线、填充、文本与内嵌位图",
      "缩略图侧栏、缩放、适应页宽与适应整页查看",
    ],
    limitations: [
      "复杂的实时特效、网格填充、自定义纹理与缺失字体可能与 CorelDRAW 显示略有差异",
      "仅提供只读预览，不支持编辑或导出",
      "单文件上限 128 MiB、最多 512 页、总页面输出 64 MiB，解析预算 30 秒",
    ],
    faq: [
      {
        question: "在 Mac 或 Windows 上打开 CDR 文件需要安装 CorelDRAW 吗？",
        answer:
          "不需要。无论在 macOS、Windows 还是 Linux 上，都可以直接在浏览器本地查看，无需安装 CorelDRAW，也不会上传设计稿。",
      },
      {
        question: "支持哪些版本的 CorelDRAW 文件？",
        answer:
          "同时支持早期 RIFF 结构以及 X4 及以后采用 ZIP 容器的现代 CDR 与 CDT 模板文件。",
      },
    ],
  },
  {},
  undefined,
  ["cdt"],
);

export const cmxFormat = defineFormat(
  "cmx",
  "graphic-design",
  4,
  {
    name: "Corel Presentation Exchange CMX",
    title: "Open CMX Vector Files Online",
    description: "View Corel CMX vector exchange artwork locally in your browser with zoom and page controls and no upload.",
    introduction:
      "CMX is the Corel Presentation Exchange vector format used to share clipart, drawings and page graphics across Corel applications. Anyfile renders CMX pages locally in your browser with no installation or upload.",
    canShow: [
      "Vector paths, fills, text and multi-page clipart layouts",
      "Zoom, fit-width, fit-page and thumbnail navigation",
    ],
    limitations: [
      "Some proprietary Corel effects and unavailable fonts may look different from CorelDRAW",
      "Read-only preview with no editing",
      "128 MiB file limit, 512 pages, 64 MiB total page output and a 30-second parsing budget",
    ],
    faq: [
      {
        question: "How is CMX different from CDR?",
        answer:
          "CMX is Corel's portable vector exchange format for clipart and cross-app artwork, while CDR is CorelDRAW's full project format. Anyfile opens both locally.",
      },
    ],
  },
  {
    name: "Corel CMX 矢量交换文件",
    title: "在线打开 CMX 矢量文件",
    description: "无需安装 CorelDRAW 或上传文件，在浏览器本地预览 Corel CMX 矢量交换图形。",
    introduction:
      "CMX（Corel Presentation Exchange）是 Corel 套件用于跨应用交换剪贴画与矢量图的格式。Anyfile 直接在本地浏览器中渲染 CMX 页面，无需安装软件或上传文件。",
    canShow: [
      "矢量路径、填充、文字与多页剪贴画版面",
      "缩放、适应页宽、适应整页与缩略图切换",
    ],
    limitations: [
      "部分专有特效与缺失字体可能与 CorelDRAW 原始显示存在差异",
      "仅提供只读预览，不支持编辑",
      "单文件上限 128 MiB、最多 512 页、总页面输出 64 MiB，解析预算 30 秒",
    ],
    faq: [
      {
        question: "CMX 和 CDR 格式有什么区别？",
        answer:
          "CMX 是 Corel 的便携矢量交换格式，常用于剪贴画与跨程序共享；CDR 是 CorelDRAW 的完整工程格式。Anyfile 均支持本地直接查看。",
      },
    ],
  },
);

import { defineFormat } from "./define-format";

export const pubFormat = defineFormat(
  "pub",
  "documents",
  3,
  {
    name: "Microsoft Publisher PUB",
    title: "Open PUB Publisher Files Online",
    description: "View PUB publications page by page in your browser, with thumbnails and zoom and no file upload.",
    introduction:
      "PUB is the Microsoft Publisher desktop publishing format used for flyers, brochures, newsletters and booklets. Anyfile reads PUB pages locally in your browser with no installation or upload.",
    canShow: [
      "Multi-page layouts, text frames, shapes, tables and embedded graphics",
      "Page thumbnails, zoom, fit-width and fit-page navigation",
    ],
    limitations: [
      "Some Publisher fonts, WordArt and proprietary layout effects may differ from Microsoft Publisher",
      "Read-only preview with no editing or macro execution",
      "128 MiB file limit, 512 pages, 64 MiB total page output and a 30-second parsing budget",
    ],
    faq: [
      {
        question: "Do I need Microsoft Publisher to open PUB files?",
        answer:
          "No. Anyfile opens Publisher files directly in your browser on Windows, macOS or Linux without installing Microsoft Publisher or uploading your document.",
      },
      {
        question: "What about SSH .pub public key files?",
        answer:
          "Plain-text SSH .pub keys are detected automatically and opened in the text viewer instead of the Publisher viewer.",
      },
    ],
  },
  {
    name: "Microsoft Publisher PUB",
    title: "在线打开 PUB Publisher 文件",
    description:
      "无需安装 Microsoft Publisher 或上传文件，在浏览器中逐页查看 .pub 传单、宣传册与通讯稿。",
    introduction:
      "PUB 是 Microsoft Publisher 的桌面出版格式，常用于传单、宣传册、简报与小册子。Anyfile 直接在本地浏览器中逐页预览 PUB 文档，无需安装软件或上传文件。",
    canShow: [
      "多页版面、文本框、形状、表格与内嵌图片",
      "缩略图侧栏、缩放、适应页宽与适应整页浏览",
    ],
    limitations: [
      "部分 Publisher 字体、艺术字与专有排版效果可能与 Microsoft Publisher 略有差异",
      "仅提供只读预览，不支持编辑或宏执行",
      "单文件上限 128 MiB、最多 512 页、总页面输出 64 MiB，解析预算 30 秒",
    ],
    faq: [
      {
        question: "打开 PUB 文件需要安装 Microsoft Publisher 吗？",
        answer:
          "不需要。无论在 Windows、macOS 还是 Linux 上，都可以直接在浏览器本地打开，无需安装 Microsoft Publisher，也不会上传文件。",
      },
      {
        question: "SSH 的 .pub 公钥文件会被误判吗？",
        answer:
          "不会。纯文本 SSH .pub 公钥会自动识别并交由文本查看器打开，不会进入 Publisher 查看器。",
      },
    ],
  },
);

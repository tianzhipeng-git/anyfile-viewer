import { libreOfficeAlternative } from "./archive-shared";
import { defineFormat } from "./define-format";

export const odtFormat = defineFormat("odt", "documents", 3,
  {
    name: "OpenDocument text",
    title: "Open ODT Documents Online",
    description: "Read LibreOffice Writer .odt documents in your browser, including headings, tables, notes and images.",
    introduction: "ODT is the OpenDocument Text format used by LibreOffice Writer, OpenOffice, Collabora and many government or academic templates. Anyfile reads the local file in your browser and presents its headings, formatted paragraphs, lists, tables, footnotes, comments and embedded pictures without uploading anything.",
    canShow: [
      "Document outline, headings, styled paragraphs and safe hyperlinks",
      "Nested bulleted or numbered lists and multi-column tables",
      "Embedded raster images, footnotes, endnotes, comments and headers/footers",
    ],
    limitations: [
      "Exact page breaks, desktop fonts, vector drawings and mail-merge fields are not reproduced",
      "Password-protected or encrypted ODT documents cannot be opened",
    ],
    faq: [
      {
        question: "Why does an ODT document look simpler than in LibreOffice Writer?",
        answer: "Anyfile focuses on fast, local structured reading rather than replicating LibreOffice's full print-layout engine. Open the file in LibreOffice if you need exact page pagination or editing.",
      },
      {
        question: "Are my ODT files uploaded to a server?",
        answer: "No. Every part of the ODT document is unpacked and read locally inside your browser.",
      },
    ],
  },
  {
    name: "OpenDocument 文稿",
    title: "在线打开 ODT 文档",
    description: "无需安装 LibreOffice，直接在浏览器本地阅读 ODT 文稿的标题、段落、表格、脚注与内嵌图片。",
    introduction: "ODT 是 LibreOffice Writer、OpenOffice 及政务与学术模板常用的 OpenDocument 文本文档格式。Anyfile 在浏览器本地读取文档，清晰展示目录大纲、带样式的段落、列表、表格、脚注、批注与内嵌图片，全程不上传文件。",
    canShow: [
      "目录大纲、多级标题、文字样式与安全超链接",
      "嵌套无序/有序列表与多列表格",
      "内嵌位图、脚注、尾注、批注及页眉页脚",
    ],
    limitations: [
      "不还原精确打印分页、桌面字体、矢量图形与域字段",
      "无法打开带密码保护或加密的 ODT 文档",
    ],
    faq: [
      {
        question: "为什么 ODT 的版式比在 LibreOffice Writer 中简洁？",
        answer: "Anyfile 侧重快速、私密的本地结构化阅读，而非完整复现 LibreOffice 的打印排版引擎。如需精确分页或编辑，请使用 LibreOffice 打开。",
      },
      {
        question: "ODT 文档会上传到服务器吗？",
        answer: "不会。文档的全部内容均在你的浏览器本地解包与解析。",
      },
    ],
  },
  { possibleLevels: [2, 3], conditions: { en: ["Level 3 for standard ODT documents; falls back to package inspection if the document structure cannot be read."], "zh-CN": ["标准 ODT 文档为等级 3；若文档结构不可读则可切换为归档包检查。"] } },
  libreOfficeAlternative,
);

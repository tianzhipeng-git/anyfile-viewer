import { defineFormat } from "./define-format";

export const isoFormat = defineFormat(
  "iso",
  "developer-artifacts",
  4,
  {
    name: "ISO 9660 disc image",
    title: "Open ISO Disc Image Online",
    description: "Browse the volume label and file tree of an ISO 9660 image in your browser. No mounting or upload.",
    introduction: "An ISO 9660 image stores a disc file system in fixed 2048-byte blocks. Anyfile reads the volume descriptors and directory records sector by sector, so a large image opens quickly and stays on your device.",
    canShow: ["Volume label, block layout and system identifiers", "A filterable directory and file tree with sizes and dates"],
    limitations: ["Reads the ISO 9660 file system only; UDF, multi-session and encrypted images are not expanded", "Lists structure and metadata without extracting file contents"],
    faq: [{ question: "Can Anyfile mount or extract the ISO?", answer: "No. It reads the file system structure in the browser for inspection; use a disc utility when you need to mount or extract files." }],
  },
  {
    name: "ISO 9660 光盘镜像",
    title: "在线打开 ISO 光盘镜像",
    description: "在浏览器中浏览 ISO 9660 镜像的卷标与文件树，无需挂载或上传。",
    introduction: "ISO 9660 镜像以固定 2048 字节的块存储光盘文件系统。Anyfile 按扇区读取卷描述符与目录记录，大镜像也能快速打开，且始终保留在当前设备。",
    canShow: ["卷标、块布局与系统标识", "可筛选的目录与文件树，含大小与时间"],
    limitations: ["仅读取 ISO 9660 文件系统；不展开 UDF、多会话与加密镜像", "只列出结构与元数据，不解压文件内容"],
    faq: [{ question: "Anyfile 能挂载或解压 ISO 吗？", answer: "不能。它在浏览器中读取文件系统结构以供检查；需要挂载或解压时请使用光盘工具。" }],
  },
  { possibleLevels: [4] },
  [{ name: "System disc tools", url: "https://en.wikipedia.org/wiki/ISO_9660", reason: { en: "Use a disc utility when you need to mount or extract files from an image.", "zh-CN": "需要挂载镜像或解压文件时，请使用光盘工具。" } }],
);

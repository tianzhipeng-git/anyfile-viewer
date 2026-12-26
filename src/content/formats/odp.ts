import { libreOfficeAlternative } from "./archive-shared";
import { defineFormat } from "./define-format";

export const odpFormat = defineFormat("odp", "documents", 3,
  {
    name: "OpenDocument presentation",
    title: "Open ODP Presentations Online",
    description: "View LibreOffice Impress .odp slides, bullet lists, tables, images and speaker notes in your browser.",
    introduction: "ODP is the OpenDocument Presentation format created by LibreOffice Impress and Apache OpenOffice. Anyfile opens .odp decks directly in your browser as structured slide cards showing each slide's title, bullets, tables, embedded images, comments and speaker notes with zero server uploads.",
    canShow: [
      "Slide-by-slide cards with titles, hidden-slide markers and slide dimensions",
      "Bullet lists, formatted text, tables and embedded slide pictures",
      "Presenter speaker notes and slide comments",
    ],
    limitations: [
      "Slide transitions, animations, master-slide themes and vector shapes are not played or drawn",
      "Password-protected ODP presentations cannot be opened",
    ],
    faq: [
      {
        question: "Can Anyfile play ODP slide animations and transitions?",
        answer: "No. Anyfile renders each slide as a static review card so you can inspect slide text, tables, images and speaker notes quickly without LibreOffice Impress.",
      },
      {
        question: "Can I read speaker notes inside an ODP deck?",
        answer: "Yes. Any speaker notes saved on a slide appear directly beneath that slide's content.",
      },
    ],
  },
  {
    name: "OpenDocument 演示文稿",
    title: "在线打开 ODP 演示文稿",
    description: "无需安装 LibreOffice Impress，直接在浏览器本地查看 ODP 幻灯片内容、表格、图片与演讲者备注。",
    introduction: "ODP 是 LibreOffice Impress 与 Apache OpenOffice 使用的 OpenDocument 演示文稿格式。Anyfile 在浏览器本地以逐页幻灯片卡片展示标题、要点列表、表格、内嵌图片、批注与演讲者备注，文件不会离开本机。",
    canShow: [
      "逐页幻灯片卡片、标题、隐藏页标记与页面尺寸",
      "要点列表、文字样式、表格与幻灯片内嵌图片",
      "演讲者备注与幻灯片批注",
    ],
    limitations: [
      "不播放幻灯片切换与动画效果，也不绘制母版主题与矢量形状",
      "无法打开带密码保护的 ODP 演示文稿",
    ],
    faq: [
      {
        question: "Anyfile 能播放 ODP 幻灯片动画和切换效果吗？",
        answer: "不能。Anyfile 将每页幻灯片呈现为静态审阅卡片，便于在不安装 LibreOffice Impress 的情况下快速阅读文字、表格、图片与备注。",
      },
      {
        question: "能看到 ODP 里的演讲者备注吗？",
        answer: "可以。每页幻灯片附带的演讲者备注会直接显示在该页卡片下方。",
      },
    ],
  },
  { possibleLevels: [2, 3], conditions: { en: ["Level 3 for standard ODP presentations; falls back to package inspection if the slide content cannot be read."], "zh-CN": ["标准 ODP 演示文稿为等级 3；若幻灯片内容不可读则可切换为归档包检查。"] } },
  libreOfficeAlternative,
);

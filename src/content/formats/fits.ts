import { defineFormat } from "./define-format";

export const fitsFormat = defineFormat(
  "fits",
  "images-video",
  3,
  {
    name: "FITS astronomy image and table",
    title: "Open FITS Astronomy Files Online",
    description: "Read FITS images, WCS coordinates and data tables locally — no upload, no astronomy software.",
    introduction: "FITS (Flexible Image Transport System) is the standard container for astronomical images and tables, used by telescopes, observatories and space missions. It stores a chain of header-data units: keyword cards with WCS sky coordinates, image pixel arrays, and binary or ASCII tables. Anyfile parses those headers and previews the pixels and rows on your device without installing DS9 or FITS Liberator.",
    canShow: [
      "Header data unit (HDU) list with types, shapes, BITPIX and data sizes",
      "Every header card: keyword, value and comment, with instant filtering",
      "Grey-scale image preview of 8/16/32/64-bit integer and 32/64-bit float images with zoom and pan",
      "Image value statistics: minimum, maximum, mean, BSCALE and BZERO",
      "World Coordinate System fields: CTYPE, CRVAL, CRPIX, CDELT and units",
      "Binary and ASCII table rows with column names and units, paged on demand",
    ],
    limitations: [
      "Tiles, hypercube axes beyond the first plane and compressed image HDUs (fpack) are not decoded",
      "Data types outside the standard BITPIX and table formats (e.g. variable-length columns) show placeholders",
      "Input is capped at 256 MiB and 16 Mi pixels; larger images show their leading rows",
    ],
    faq: [
      {
        question: "Is my FITS file uploaded or analysed on a server?",
        answer: "No. The file is read locally in your browser with byte-range slices; nothing is uploaded and no network request is made.",
      },
      {
        question: "Why is the image shown in grey-scale?",
        answer: "FITS stores raw numeric pixel values, usually one channel per plane. Anyfile stretches the value range linearly to grey levels so structure is visible; the true numbers appear in the statistics panel.",
      },
    ],
  },
  {
    name: "FITS 天文图像与数据表",
    title: "在线打开 FITS 天文数据文件",
    description: "在本地查看 FITS 图像、WCS 坐标与数据表 —— 无需上传，无需安装天文软件。",
    introduction: "FITS（灵活图像传输系统）是天文图像与数据表的标准容器，被望远镜、天文台与空间任务广泛使用。它由一串头数据单元组成：带 WCS 天球坐标的关键字卡片、图像像素数组以及二进制或 ASCII 数据表。Anyfile 在本地解析这些头信息并预览像素与表格行，无需安装 DS9 或 FITS Liberator。",
    canShow: [
      "头数据单元（HDU）列表：类型、维度、BITPIX 与数据大小",
      "每张头信息卡片：关键字、值与注释，支持即时筛选",
      "8/16/32/64 位整型与 32/64 位浮点图像的灰度预览，可缩放与拖动",
      "图像数值统计：最小值、最大值、平均值、BSCALE 与 BZERO",
      "世界坐标系统（WCS）字段：CTYPE、CRVAL、CRPIX、CDELT 与单位",
      "二进制与 ASCII 数据表的行列，含列名与单位，按需分页",
    ],
    limitations: [
      "不支持分块、超立方体首个平面以外的轴以及压缩图像 HDU（fpack）",
      "标准 BITPIX 与表格式之外的数据类型（如变长列）只显示占位符",
      "输入上限 256 MiB、1600 万像素；更大的图像只显示前若干行",
    ],
    faq: [
      {
        question: "FITS 文件会被上传或在服务器上分析吗？",
        answer: "不会。文件在浏览器内通过字节范围切片本地读取，不上传，也不发起任何网络请求。",
      },
      {
        question: "为什么图像以灰度显示？",
        answer: "FITS 保存的是原始数值像素，通常每个平面一个通道。Anyfile 把数值范围线性拉伸为灰度以显示结构，真实数值可在统计面板查看。",
      },
    ],
  },
  { possibleLevels: [3, 4] },
  undefined,
  ["fts"],
);

import { defineFormat } from "./define-format";

export const sevenZipFormat = defineFormat(
  "7z",
  "developer-artifacts",
  2,
  {
    name: "7z archive",
    title: "Open and Inspect 7z Archive Files Online",
    description: "Browse the directory tree and preview files inside a 7z archive locally in your browser without uploading.",
    introduction: "7z is the open container format created by 7-Zip, commonly using LZMA or LZMA2 compression and solid blocks to achieve high compression ratios. Anyfile verifies the 32-byte 7z signature header and reads the archive directory locally via a sandboxed WebAssembly worker so macOS and browser users can inspect 7z contents without installing desktop software.",
    canShow: [
      "7z signature header fields including format version, header encoding, next-header offset and CRC",
      "Filterable directory listing with entry paths, file types, uncompressed sizes and encryption flags",
      "On-demand local preview of individual unencrypted files inside the archive up to 64 MiB",
    ],
    limitations: [
      "Input archives are limited to 128 MiB in the browser; split multi-volume 7z archives are not supported",
      "Header-encrypted 7z archives only display start-header metadata and cannot list filenames without a password",
      "Encrypted entries are flagged but never decrypted; editing or repacking archives is not supported",
    ],
    faq: [
      {
        question: "Can Anyfile open 7z files on macOS without installing 7-Zip?",
        answer: "Yes. Anyfile decodes 7z directory metadata and previews individual files locally inside your browser using a WebAssembly libarchive/liblzma worker, with no file upload.",
      },
      {
        question: "What happens if a 7z archive is password-protected?",
        answer: "If only file data is encrypted, Anyfile still lists the filenames and marks them as encrypted. If the archive header itself is encrypted, Anyfile shows the 7z start-header metadata and a notice without asking for a password.",
      },
    ],
  },
  {
    name: "7z 归档",
    title: "在线打开与查看 7z 压缩归档",
    description: "在浏览器本地浏览 7z 压缩包目录并预览单个未加密文件，无需上传服务器。",
    introduction: "7z 是 7-Zip 推出的开放压缩归档格式，常采用 LZMA/LZMA2 与固实压缩以获得高压缩率。Anyfile 在本地校验 32 字节 7z 起始头，并通过沙箱 WebAssembly Worker 读取归档目录，让 macOS 与浏览器用户无需安装桌面解压软件即可查看 7z 内容。",
    canShow: [
      "7z 起始头元数据，包括格式版本、头部编码类型、下一头部偏移与 CRC 校验",
      "可按路径筛选的目录列表，含条目类型、原始大小与加密标记",
      "按需在本地预览归档内单个未加密文件（单文件上限 64 MiB）",
    ],
    limitations: [
      "浏览器输入归档上限为 128 MiB，不支持分卷 7z 归档",
      "文件头加密的 7z 仅展示起始头元数据与提示，不解密文件名或正文",
      "仅提供只读查看与预览，不支持输入密码解密或重新打包编辑",
    ],
    faq: [
      {
        question: "在 macOS 上没有安装 7-Zip 能直接查看 7z 文件吗？",
        answer: "可以。Anyfile 在浏览器内通过 WebAssembly libarchive/liblzma Worker 本地读取 7z 目录并预览单个条目，文件内容不上传服务器。",
      },
      {
        question: "加密的 7z 文件会如何处理？",
        answer: "若仅加密文件内容，Anyfile 仍可列出文件名并标注加密状态；若连同文件头一起加密，则仅展示 7z 起始头字段与限制说明，不尝试解密。",
      },
    ],
  },
  { possibleLevels: [1, 2] },
  [{ name: "7-Zip", url: "https://www.7-zip.org/", reason: { en: "Use 7-Zip when you need full disk extraction, password decryption, split volumes or archive creation.", "zh-CN": "需要完整解压到磁盘、密码解密、分卷拼接或创建归档时，请使用 7-Zip。" } }],
  [],
);

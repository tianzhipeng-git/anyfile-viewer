import { defineFormat } from "./define-format";

export const ddsFormat = defineFormat(
  "dds",
  "images-video",
  4,
  {
    name: "DirectDraw Surface texture",
    title: "Open DDS Texture Files Online",
    description: "View DDS textures locally with mipmaps, cubemap faces, normal-map preview and channel inspection.",
    introduction: "DDS (DirectDraw Surface) stores compressed and uncompressed GPU textures for games, 3D engines and skyboxes. Anyfile decodes DX9 and DX10 DDS files locally in your browser without uploading proprietary art assets.",
    canShow: [
      "Compressed BC1–BC7 (DXT1/DXT3/DXT5/ATI1/ATI2/BC6H/BC7) and uncompressed RGBA, BGRA, float and HDR textures",
      "Mipmap level switching, 6-face cubemaps (individual faces and 4×3 cross layout), texture arrays and 3D volume slices",
      "Channel isolation (RGBA, RGB, R, G, B, Alpha), tangent-space normal reconstruction and HDR exposure controls",
    ],
    limitations: [
      "Read-only inspection; no re-encoding, mipmap generation or format conversion",
      "Exotic or vendor-specific DXGI formats fall back to header metadata preview",
      "Files are limited to 256 MiB input and 64 million pixels per surface",
    ],
    faq: [
      {
        question: "Can I inspect DDS mipmaps and cubemap faces without installing game tools?",
        answer: "Yes. Anyfile lets you switch between every mipmap level, inspect individual cubemap faces or view all six faces in a 4×3 cross layout directly in your browser.",
      },
    ],
  },
  {
    name: "DirectDraw Surface 纹理",
    title: "在线打开 DDS 纹理文件",
    description: "在浏览器本地查看 DDS 游戏与三维纹理，支持 Mipmap 层级切换、立方体贴图、法线重建与单通道检查。",
    introduction: "DDS（DirectDraw Surface）广泛用于游戏引擎、三维材质与天空盒纹理。Anyfile 在浏览器本地解码 DX9 与 DX10 格式的 DDS 文件，美术资产无需上传服务器。",
    canShow: [
      "BC1–BC7（DXT1/DXT3/DXT5/ATI1/ATI2/BC6H/BC7）块压缩及未压缩 RGBA、浮点与 HDR 纹理",
      "Mipmap 层级切换、六面立方体贴图（单面与 4×3 展开图）、纹理数组与三维切片导航",
      "RGBA/RGB/R/G/B/Alpha 单通道分离、切线空间法线重建与 HDR 曝光调节",
    ],
    limitations: [
      "仅提供只读查看，不支持重新压缩、生成 Mipmap 或格式转换",
      "少见或厂商私有 DXGI 格式仅显示文件头元数据",
      "单文件上限 256 MiB，单面像素上限 6400 万",
    ],
    faq: [
      {
        question: "无需安装游戏引擎或看图插件也能查看 DDS 的 Mipmap 和立方体贴图吗？",
        answer: "可以。Anyfile 支持直接在浏览器中切换各级 Mipmap，逐面查看立方体贴图或以 4×3 展开图一次查看全部六个面。",
      },
    ],
  },
  { possibleLevels: [2, 4], verification: "pending" },
);

export const ktxFormat = defineFormat(
  "ktx",
  "images-video",
  4,
  {
    name: "Khronos KTX & KTX2 texture",
    title: "Open KTX & KTX2 Texture Files Online",
    description: "Inspect KTX and KTX2 GPU textures locally with mipmaps, cubemaps, channel views and metadata.",
    introduction: "KTX and KTX2 are Khronos standard container formats for OpenGL, WebGL and Vulkan textures. Anyfile inspects headers, key-value metadata and decodes BC1–BC7, ETC2/EAC and uncompressed textures locally without uploading files.",
    canShow: [
      "KTX 1.1 and KTX 2.0 textures including Zstandard and ZLIB supercompressed mip levels",
      "BC1–BC7, ETC1/ETC2/EAC and uncompressed LDR/HDR pixel formats with mipmap and cubemap navigation",
      "Channel isolation (R, G, B, Alpha, Normal) and full Khronos key-value metadata tables",
    ],
    limitations: [
      "KTX2 BasisLZ/UASTC, ASTC and PVRTC textures open as metadata-only previews",
      "Read-only inspection; no transcoding or export",
      "Files are limited to 256 MiB input, 128 MiB per decompressed level and 64 million pixels per surface",
    ],
    faq: [
      {
        question: "Does Anyfile support Zstandard-compressed KTX2 files?",
        answer: "Yes. KTX2 files using Zstandard or ZLIB supercompression with BC1–BC7, ETC2/EAC or uncompressed Vulkan formats are decoded locally in your browser.",
      },
    ],
  },
  {
    name: "Khronos KTX 与 KTX2 纹理",
    title: "在线打开 KTX 与 KTX2 纹理文件",
    description: "在浏览器本地查看 Khronos KTX 1.1 与 KTX 2.0 纹理，支持 Mipmap、立方体贴图、通道检查与键值元数据。",
    introduction: "KTX 与 KTX2 是 Khronos 推出的 OpenGL、WebGL 与 Vulkan 标准纹理容器。Anyfile 在本地解析文件头、键值元数据并解码 BC1–BC7、ETC2/EAC 及未压缩纹理，文件不上传服务器。",
    canShow: [
      "KTX 1.1 与 KTX 2.0 容器，支持 Zstandard 与 ZLIB 超压缩 Mipmap 层级",
      "BC1–BC7、ETC1/ETC2/EAC 与未压缩 LDR/HDR 格式，支持 Mipmap 与立方体贴图浏览",
      "单通道分离（R/G/B/Alpha/法线）与完整 Khronos 键值元数据展示",
    ],
    limitations: [
      "KTX2 BasisLZ/UASTC、ASTC 与 PVRTC 纹理当前仅提供元数据预览",
      "仅支持只读检查，不提供转码或导出",
      "单文件上限 256 MiB，单层解压上限 128 MiB，单面像素上限 6400 万",
    ],
    faq: [
      {
        question: "支持经过 Zstandard 压缩的 KTX2 文件吗？",
        answer: "支持。采用 Zstandard 或 ZLIB 超压缩且像素格式为 BC1–BC7、ETC2/EAC 或未压缩 Vulkan 格式的 KTX2 文件均可直接在本地解码显示。",
      },
    ],
  },
  { possibleLevels: [2, 4], verification: "pending" },
  undefined,
  ["ktx2"],
);
